import {isRouterCapableHandset,supportedHandsets} from "./handset-model.js?v=0.28.1";

const value=(node,selector)=>node?.querySelector(selector)?.textContent?.trim()||"";
const direct=(node,tag)=>[...(node?.children||[])].find(child=>child.tagName===tag)||null;
const children=(node,tag)=>[...(node?.children||[])].filter(child=>!tag||child.tagName===tag);
const bool=value=>String(value).toLowerCase()==="true"||String(value)==="1";
const split=value=>String(value||"").split(",").map(item=>item.trim()).filter(Boolean);
const property=(node,name)=>[...node.querySelectorAll(":scope > Properties > DNProperty")].find(item=>value(item,"Name")===name)?.querySelector("Value")?.textContent?.trim()||"";
const parameter=(root,name)=>children(direct(root,"Parameters"),"Parameter").find(item=>value(item,":scope > Name")===name)?.querySelector(":scope > Value")?.textContent?.trim()||"";
const makeId=prefix=>`${prefix}-${globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)}`;
const xmlAttributes=source=>Object.fromEntries([...String(source||"").matchAll(/([\w:-]+)="([^"]*)"/g)].map(match=>[match[1],match[2].replaceAll("&quot;",'"').replaceAll("&amp;","&")]));
const durationSeconds=raw=>{const text=String(raw||"").trim();if(!text)return "";const number=Number.parseInt(text,10);if(!Number.isFinite(number))return "0";return String(/minute/i.test(text)?number*60:number)};
const codecName=raw=>{const text=String(raw||"").toUpperCase();if(/PCMU|G711U/.test(text))return "G711U";if(/PCMA|G711A/.test(text))return "G711A";if(text.includes("G722"))return "G722";if(text.includes("G729"))return "G729";if(text.includes("OPUS"))return "OPUS";return ""};

export function parsePhoneDeviceSettings(raw=""){
  const root=String(raw).match(/<PhoneDevice\b([^>]*)>/i),attributes=xmlAttributes(root?.[1]||""),codecs=[...String(raw).matchAll(/<Codec\b([^>]*)>/gi)].map(match=>{const item=xmlAttributes(match[1]);return {priority:Number(item.Priority||999),name:codecName(item.DisplayText||item.payload)}}).filter(item=>item.name).sort((a,b)=>a.priority-b.priority).map(item=>item.name);
  return {IsRouter:attributes.IsSbc==="1",RouterKey:attributes.SbcName||"",DssTransferMethod:attributes.XferType==="AttXfer"?"Attended":"Blind",TimeFormat:/12/.test(attributes.TimeFormat||"")?"12 hour":"24 hour",BacklightTimeout:durationSeconds(attributes.Backlight),ScreenSaverTimeout:durationSeconds(attributes.ScreenSaver),CodecPriorities:[...new Set(codecs)]};
}

export function identifyImportedHandset(label="",template=""){
  const combined=`${label} ${template}`;
  for(const [make,models] of Object.entries(supportedHandsets))for(const model of [...models].sort((a,b)=>b.length-a.length)){const pattern=model.split(/[- ]+/).map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("[- ]?");if(new RegExp(`(?:^|[^A-Z0-9])${pattern}(?:$|[^A-Z0-9])`,"i").test(combined))return {Make:make,Model:model}}
  return null;
}

export function normaliseImportedTimezone(raw,fallback="Australia/Brisbane"){
  const input=String(raw||"").trim();if(!input)return fallback;
  if(/^[A-Za-z_]+\/[A-Za-z0-9_+\/-]+$/.test(input))return input;
  const australia=input.match(/Australia\(([^)]+)\)/i);if(australia)return `Australia/${australia[1].trim().replaceAll(" ","_")}`;
  const nz=input.match(/New Zealand\(([^)]+)\)/i);if(nz)return `Pacific/${nz[1].trim().replaceAll(" ","_")}`;
  if(/(?:^|\s)(?:UTC|GMT)(?:$|[+-])/i.test(input))return "UTC";
  return fallback;
}

function destination(node){
  if(!node)return {type:"None",number:""};
  const type=value(node,":scope > To")||"None",internal=node.querySelector(":scope > Internal")?.getAttribute("DN")||"",external=value(node,":scope > External");
  return {type,number:internal||external};
}

function schedule(node){
  const output={};
  for(const day of ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"]){
    const periods=[...node.querySelectorAll(":scope > PeriodsOfDay")].find(item=>item.getAttribute("DayOfWeek")?.toLowerCase()===day);
    const range=periods?.querySelector("PeriodOfDay");
    output[day]={Enabled:Boolean(range),OfficeStart:range?.getAttribute("begin")||"",OfficeEnd:range?.getAttribute("end")||"",BreakStart:"",BreakEnd:""};
  }
  return output;
}

function parseCompactRoute(route){
  const raw=String(route||"").trim();
  if(!raw||raw==="ProceedWithNoExceptions.."||raw==="None..")return {type:"None",destination:""};
  if(raw.startsWith("External.."))return {type:"External",destination:raw.slice("External..".length)};
  const first=raw.indexOf("."),last=raw.lastIndexOf(".");
  if(first<1)return {type:"None",destination:""};
  return {type:raw.slice(0,first),destination:raw.slice(first+1,last>first?last:undefined)};
}

function groupCallHandling(group){
  const route=key=>parseCompactRoute(value(group,`:scope > ${key}`));
  const office=route("OfficeHoursRoute"),breakTime=route("BreakTimeRoute"),after=route("OutOfOfficeHoursRoute"),holiday=route("HolidaysRoute");
  return {OfficeHoursDestinationType:office.type,OfficeHoursDestination:office.destination,BreakTimeDestinationType:breakTime.type,BreakTimeDestination:breakTime.destination,OutOfOfficeHoursDestinationType:after.type,OutOfOfficeHoursDestination:after.destination,HolidaysDestinationType:holiday.type,HolidaysDestination:holiday.destination};
}

function departments(tenant,globalTimezone){
  const groups=children(direct(tenant,"Groups"),"Group"),result=[];
  const add=(group,name)=>{
    const hours=schedule(direct(group,"Hours")),breaks=schedule(direct(group,"BreakTime"));
    for(const day of Object.keys(hours)){hours[day].BreakStart=breaks[day]?.OfficeStart||"";hours[day].BreakEnd=breaks[day]?.OfficeEnd||""}
    result.push({Name:name,Number:value(group,":scope > Number"),PromptSet:property(group,"PROMPTSETID")||"English",Language:property(group,"LANGUAGE_OVERRIDE")||"English",PublishToAll:property(group,"GLOBALLY_VISIBLE")!=="0",Timezone:normaliseImportedTimezone(property(group,"TIMEZONE_ID"),globalTimezone),CallHandling:groupCallHandling(group),Hours:hours});
  };
  const defaultGroup=groups.find(group=>value(group,":scope > Name")==="__DEFAULT__");
  if(defaultGroup)add(defaultGroup,"Default");
  else result.push({Name:"Default",Number:"GRP0000",PromptSet:"English",Language:"English",PublishToAll:true,Timezone:globalTimezone,CallHandling:{},Hours:{}});
  for(const group of groups){if(value(group,":scope > Name")==="__DEFAULT__")continue;add(group,value(group,":scope > Name"));}
  return result;
}
function membershipByDn(tenant){
  const result=new Map(),roleNames={users:"User",receptionists:"Reception",supervisors:"Supervisor",group_admins:"Department Administrator",managers:"Manager",group_owners:"Owner",system_admins:"System Admin",system_owners:"System Owner"};
  for(const group of children(direct(tenant,"Groups"),"Group")){
    const groupName=value(group,":scope > Name"),department=groupName==="__DEFAULT__"?"Default":groupName;
    for(const member of children(direct(group,"Members"),"Member")){
      const dn=member.getAttribute("DN"),role=member.querySelector(":scope > role")?.getAttribute("name")||"users";
      if(dn&&(!result.has(dn)||member.getAttribute("IsPrimary")==="true"))result.set(dn,{Department:department,PlannedRole:roleNames[role]||"User"});
    }
  }
  return result;
}

function extensions(tenant){
  const memberships=membershipByDn(tenant);
  return children(direct(tenant,"DN"),"Extension").map((item,index)=>({
    Number:value(item,":scope > Number"),FirstName:value(item,":scope > FirstName"),LastName:value(item,":scope > LastName"),EmailAddress:value(item,":scope > EmailAddress"),
    MobileNumber:property(item,"MOBILENUMBER"),OutboundCallerId:property(item,"OUTBOUND_CALLER_ID"),Department:memberships.get(value(item,":scope > Number"))?.Department||"Default",PlannedRole:index===0?"System Owner":(memberships.get(value(item,":scope > Number"))?.PlannedRole||"User"),
    AuthID:value(item,":scope > AuthID"),AuthPassword:value(item,":scope > AuthPassword"),AllowLanOnly:property(item,"ALLOW_LAN_ONLY")!=="0",RecordCalls:bool(value(item,":scope > RecordCalls")),
    TemplateFilename:property(item,"TEMPLATE_FILENAME"),MAC:property(item,"MAC"),Codecs:[],Language:"English",ProvisionType:"LocalLan"
  }));
}

function handsets(tenant,timezone){
  const pending=[];
  for(const extension of children(direct(tenant,"DN"),"Extension")){
    const extensionNumber=value(extension,":scope > Number");
    for(const device of children(direct(extension,"PhoneDevices"),"PhoneDevice")){
      const model=identifyImportedHandset(value(device,":scope > ProvisioningFilename2"),value(device,":scope > TemplateFilename")),mac=value(device,":scope > MAC").replace(/[^a-f0-9]/gi,"").toUpperCase();
      if(!model||!/^[A-F0-9]{12}$/.test(mac))continue;
      const settings=parsePhoneDeviceSettings(value(device,":scope > Settings")),id=makeId("handset");
      pending.push({Id:id,Extension:extensionNumber,...model,MAC:mac,Selected:false,Type:settings.IsRouter&&isRouterCapableHandset(model)?"Router":"Normal",RouterHandsetId:"",DssTransferMethod:settings.DssTransferMethod,Timezone:timezone,TimeFormat:settings.TimeFormat,BacklightTimeout:settings.BacklightTimeout||"60",ScreenSaverTimeout:settings.ScreenSaverTimeout||"300",CodecPriorities:settings.CodecPriorities.length?settings.CodecPriorities:["G711A","G711U","G722","G729"],_routerKey:settings.RouterKey});
    }
  }
  const routers=new Map(pending.filter(item=>item.Type==="Router"&&item._routerKey).map(item=>[item._routerKey,item.Id]));
  return pending.map(item=>{const {_routerKey,...output}=item;if(output.Type==="Normal"&&_routerKey)output.RouterHandsetId=routers.get(_routerKey)||"";return output});
}

function systemObjects(tenant){
  const output=new Map();
  for(const group of children(direct(tenant,"Groups"),"Group")){
    const number=value(group,":scope > Number");
    if(number)output.set(number,{kind:"department",item:group});
  }
  for(const item of children(direct(tenant,"DN"))){
    const number=value(item,":scope > Number");if(!number)continue;
    if(item.tagName==="IVR"&&!['777','QCB'].includes(number))output.set(number,{kind:"ivr",item});
    if(item.tagName==="Queue")output.set(number,{kind:"queue",item});
    if(item.tagName==="RingGroup")output.set(number,{kind:"ring-group",item});
  }
  return output;
}

function destinationNode(dest,objects,flow,seen=new Map()){
  // Resolve the department's route point into its four configured time-based branches.
  // A RoutePoint is not a user extension, even though it is represented by a DN.
  const object=objects.get(dest.number);
  if(object?.kind==="department" && ["RoutePoint","Group","Extension"].includes(dest.type)){
    const key=`department:${dest.number}`;
    if(seen.has(key))return seen.get(key);
    const group=object.item, department=value(group,":scope > Name"),name=department==="__DEFAULT__"?"Default":department;
    const node={id:makeId("node"),type:"time-based",x:0,y:0,data:{officeHours:`${name} (${dest.number}) department hours`,breakHours:`${name} department breaks`,departmentName:name,departmentNumber:dest.number}};
    seen.set(key,node);flow.nodes.push(node);
    for(const [output,routeName] of [["office","OfficeHoursRoute"],["break","BreakTimeRoute"],["after","OutOfOfficeHoursRoute"],["holiday","HolidaysRoute"]]){
      const route=parseCompactRoute(value(group,`:scope > ${routeName}`));
      // Separate copies permit repeated targets such as Queue 801 for both open and break.
      // The canvas allows only one incoming connector per node.
      const target=destinationNode({type:route.type,number:route.destination},objects,flow,new Map(seen));
      flow.edges.push({id:makeId("edge"),from:node.id,fromOutput:output,to:target.id});
    }
    return node;
  }
  const key=`${dest.type}:${dest.number}`;if(seen.has(key))return seen.get(key);
  let node;
  if(object){
    const item=object.item;
    if(object.kind==="queue")node={id:makeId("node"),type:"queue",x:0,y:0,data:{importedExisting:true,name:value(item,":scope > Name"),extension:dest.number,agents:children(direct(item,"Members"),"Member").map(x=>x.getAttribute("DN")).filter(Boolean).join(","),strategy:{RingAll:"Ring All",HuntBy3s:"Prioritized Hunt",HuntRandomStart:"Hunt Random Start",RoundRobin:"Round Robin",LongestWaiting:"Longest Waiting",LeastTalkTime:"Least Talk Time",FewestAnswered:"Fewest Answered"}[value(item,":scope > PollingStrategy")]||"Ring All",ringTime:value(item,":scope > RingTimeout")||"20",maxWait:value(item,":scope > MasterTimeout")||"120",maxCallers:property(item,"MAXCALLERSINQUEUE")||"0"}};
    else if(object.kind==="ring-group")node={id:makeId("node"),type:"ring-group",x:0,y:0,data:{importedExisting:true,name:value(item,":scope > Name"),extension:dest.number,members:children(direct(item,"Members"),"Member").map(x=>x.getAttribute("DN")).filter(Boolean).join(","),strategy:value(item,":scope > RingStrategy")==="RingAll"?"Ring All":"Prioritized Hunt",timeout:value(item,":scope > RingTime")||"20"}};
    else node={id:makeId("node"),type:"ivr",x:0,y:0,data:{importedExisting:true,name:value(item,":scope > Name"),extension:dest.number,greeting:value(item,":scope > PromptFilename"),timeout:value(item,":scope > Timeout")||"8",options:children(direct(item,"Forwards"),"IVRForward").map(forward=>({id:makeId("opt"),digit:value(forward,":scope > Number"),label:`Option ${value(forward,":scope > Number")}`,destination:{type:value(forward,":scope > ForwardType"),number:value(forward,":scope > ForwardDN")}}))}};
  }else if(dest.type==="VoiceMail")node={id:makeId("node"),type:"voicemail",x:0,y:0,data:{mailbox:dest.number,email:"",greeting:""}};
  else if(dest.type==="External")node={id:makeId("node"),type:"external-number",x:0,y:0,data:{number:dest.number}};
  else if(dest.type==="None")node={id:makeId("node"),type:"hangup",x:0,y:0,data:{}};
  else node={id:makeId("node"),type:"extension",x:0,y:0,data:{ext:dest.number}};
  seen.set(key,node);flow.nodes.push(node);
  if(object?.kind==="queue"){const next=destinationNode(destination(direct(object.item,"Destination")),objects,flow,seen);flow.edges.push({id:makeId("edge"),from:node.id,fromOutput:"timeout",to:next.id})}
  if(object?.kind==="ring-group"){const next=destinationNode(destination(direct(object.item,"Destination")),objects,flow,seen);flow.edges.push({id:makeId("edge"),from:node.id,fromOutput:"no-answer",to:next.id})}
  if(object?.kind==="ivr")for(const option of node.data.options){const target=destinationNode(option.destination,objects,flow,seen);flow.edges.push({id:makeId("edge"),from:node.id,fromOutput:`opt-${option.id}`,to:target.id});delete option.destination}
  if(object?.kind==="ivr"){
    const timeoutType=value(object.item,":scope > TimeoutForwardType"),timeoutNumber=property(object.item,"REDIRECT_UNKNOWN_TO");
    if(timeoutType&&timeoutType!=="None"&&timeoutNumber){const target=destinationNode({type:timeoutType,number:timeoutNumber},objects,flow,seen);flow.edges.push({id:makeId("edge"),from:node.id,fromOutput:"timeout",to:target.id})}
  }
  return node;
}

function inboundRule(rule){
  const forwards=direct(rule,"ForwardDestinations");
  return {Name:value(rule,":scope > Name"),DID:value(rule,":scope > Data"),office:destination(direct(forwards,"OfficeHoursDestination")),after:destination(direct(forwards,"OutOfOfficeHoursDestination"))};
}

function trunksAndFlows(root,tenant){
  const providerByName=new Map(children(direct(root,"Gateways")).map(item=>[value(item,":scope > Name"),item])),objects=systemObjects(tenant),trunks=[],callFlows=[];
  for(const line of children(direct(tenant,"DN"),"ExternalLine")){
    if(value(line,":scope > Number")==="90000")continue;
    const name=value(line,":scope > Gateway"),provider=providerByName.get(name),rules=children(direct(line,"RoutingRules"),"ExternalLineRule").filter(rule=>value(rule,":scope > Data"));
    const importedRules=[];
    for(const [index,raw] of rules.entries()){
      const rule=inboundRule(raw);importedRules.push({Name:rule.Name||`${name} - ${rule.DID}`,DID:rule.DID,OfficeHoursDestinationType:rule.office.type,OfficeHoursDestination:rule.office.number,OutOfOfficeHoursDestinationType:rule.after.type,OutOfOfficeHoursDestination:rule.after.number});
      const flow={id:makeId("flow"),name:rule.Name||`${name} - ${rule.DID}`,nodes:[],edges:[]},departmentObject=rule.office.number===rule.after.number&&rule.office.type===rule.after.type&&objects.get(rule.office.number)?.kind==="department"?objects.get(rule.office.number):null,incoming={id:makeId("node"),type:"incoming-call",x:40,y:40,data:{trunk:name,did:rule.DID,department:departmentObject?(value(departmentObject.item,":scope > Name")==="__DEFAULT__"?"Default":value(departmentObject.item,":scope > Name")):""}};flow.nodes.push(incoming);
      if(rule.office.type!==rule.after.type||rule.office.number!==rule.after.number){const time={id:makeId("node"),type:"time-based",x:300,y:40,data:{officeHours:"Imported from backup",breakHours:""}};flow.nodes.push(time);flow.edges.push({id:makeId("edge"),from:incoming.id,fromOutput:"next",to:time.id});const office=destinationNode(rule.office,objects,flow),after=destinationNode(rule.after,objects,flow);flow.edges.push({id:makeId("edge"),from:time.id,fromOutput:"office",to:office.id},{id:makeId("edge"),from:time.id,fromOutput:"after",to:after.id})}
      else{const next=destinationNode(rule.office,objects,flow);flow.edges.push({id:makeId("edge"),from:incoming.id,fromOutput:"next",to:next.id})}
      if(departmentObject){
        const start=flow.nodes.find(node=>node.type==="incoming-call"),routing=flow.nodes.find(node=>node.type==="time-based"&&node.data.departmentNumber);
        start.x=460;start.y=40;routing.x=430;routing.y=220;
        for(const [i,output] of ["office","break","after","holiday"].entries()){
          const edge=flow.edges.find(item=>item.from===routing.id&&item.fromOutput===output);
          const target=flow.nodes.find(node=>node.id===edge?.to);
          if(target){target.x=40+i*280;target.y=440;}
        }
        // Position any overflow nodes below their immediate predecessors.
        let y=650;for(const node of flow.nodes)if(node!==start&&node!==routing&&node.y===0){node.x=40+((y-650)/210%4)*280;node.y=y;y+=210;}
      }else flow.nodes.forEach((node,i)=>{node.x=40+(i%4)*280;node.y=40+Math.floor(i/4)*210});callFlows.push(flow);
    }
    trunks.push({Name:name,AuthID:value(line,":scope > AuthID"),AuthPassword:value(line,":scope > AuthPassword"),ExternalNumber:value(line,":scope > ExternalNumber"),DIDNumbers:value(line,":scope > DIDNumbers"),OutboundCallerID:property(line,"OUTBOUND_CALLER_ID"),Direction:value(line,":scope > Direction")||"Both",InboundRules:importedRules,Host:value(provider,":scope > Host")});
  }
  return {trunks,callFlows};
}

function outboundRules(tenant){
  return children(direct(tenant,"OutboundRules"),"OutboundRule").map(item=>({Name:value(item,":scope > Name"),Prefix:value(item,":scope > Prefix"),DNRanges:children(direct(item,"DNRanges")).map(range=>({From:range.getAttribute("From")||value(range,"From"),To:range.getAttribute("To")||value(range,"To")})),NumberLengthRanges:split(value(item,":scope > NumberLengthRanges")),DNGroups:children(direct(item,"DNGroups")).map(group=>group.getAttribute("Name")||group.textContent.trim()).filter(Boolean),OutboundRoutes:children(direct(item,"OutboundRoutes"),"OutboundRoute").filter(route=>value(route,":scope > Gateway")).map(route=>({Gateway:value(route,":scope > Gateway"),StripDigits:Number(value(route,":scope > StripDigits")||0),Prepend:value(route,":scope > Prepend")}))}));
}

export function isSupportedBackupVersion(version){
  return /^20\.0\.(?:7\.\d+|8\.\d+|9\.995)$/.test(String(version||"").trim());
}

export function parseBackupXml(xml){
  const document=new DOMParser().parseFromString(xml,"application/xml");if(document.querySelector("parsererror"))throw new Error("The backup database XML is invalid.");
  const root=document.documentElement;if(root.tagName!=="PhoneSystem")throw new Error("The backup database root is not PhoneSystem.");
  const version=value(root,"header > version");if(!isSupportedBackupVersion(version))throw new Error(`Supported imports are 3CX 20.0.7.x, 20.0.8.x and 20.0.9.995; selected backup is ${version||"unknown"}. Update 10 backups are not supported.`);
  const tenant=root.querySelector("Tenants > Tenant");if(!tenant)throw new Error("The backup does not contain a tenant.");
  const users=extensions(tenant),routing=trunksAndFlows(root,tenant),license=root.querySelector("license"),fqdn=root.querySelector("fqdn");
  if(!users.length)throw new Error("The backup does not contain a user extension.");
  const contact=value(license,"contact").split(/\s+/),owner=users[0];
  const internalFqdn=value(fqdn,"internalFqdn"),hostname=value(fqdn,"externalFqdn"),dnsSuffix=internalFqdn.startsWith(`${hostname}.`)?internalFqdn.slice(hostname.length+1):value(fqdn,"domainCode"),globalTimezone=normaliseImportedTimezone(parameter(root,"TIME_DATE.SELECTED_TIMEZONE"));
  return {version,options:{LicenseKey:value(license,"licensekey"),LicenseContactName:value(license,"contact"),LicenseCompanyName:value(license,"company"),LicenseEmail:value(license,"email"),LicensePhone:value(license,"phone"),ResellerId:value(license,"reseller"),Hostname:hostname,FullExternalFqdn:internalFqdn,DnsSuffix:dnsSuffix,Timezone:globalTimezone,NumberOfExtensions:String(users[0].Number.length)},ownerIdentity:{FirstName:owner.FirstName||contact.shift()||"",LastName:owner.LastName||contact.join(" ")},extensionCodecPriority:[],extensions:users,handsets:handsets(tenant,globalTimezone),departments:departments(tenant,globalTimezone),trunks:routing.trunks,outboundRules:outboundRules(tenant),callFlows:routing.callFlows,ipEntries:[]};
}

export async function parseBackupZip(buffer,JSZipImpl=globalThis.JSZip){
  if(!JSZipImpl)throw new Error("ZIP support is unavailable.");
  const zip=await JSZipImpl.loadAsync(buffer,{checkCRC32:true}),names=Object.keys(zip.files),dbNames=names.filter(name=>/^\d+Db\.xml$/i.test(name)&&!zip.files[name].dir);
  if(dbNames.length!==1)throw new Error(`Expected exactly one numeric *Db.xml file; found ${dbNames.length}.`);
  if(!zip.file("metadata")||!zip.file("OtherSettings/MappingTable.xml"))throw new Error("The backup is missing metadata or MappingTable.xml.");
  return {...parseBackupXml(await zip.file(dbNames[0]).async("text")),databaseFilename:dbNames[0],memberCount:names.filter(name=>!zip.files[name].dir).length};
}
