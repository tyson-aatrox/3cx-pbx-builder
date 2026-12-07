import {extensionMatchesPlan,extensionPlanFor} from "./extension-numbering.js?v=0.28.9";

export const callFlowNodeTypes = Object.freeze({
  "incoming-call": {
    label: "Incoming call", group: "Triggers", color: "#ff934f", start: true,
    fields: [
      {key:"trunk",label:"Aatrox trunk",type:"trunk",required:true},
      {key:"did",label:"DIDs / numbers",type:"dids",required:true},
      {key:"department",label:"Department call handling",type:"department"}
    ]
  },
  "ivr": {
    label: "Digital Receptionist", group: "Routing & logic", color: "#7c6cf0", dynamicOptions: true,
    fields: [
      {key:"name",label:"Name",type:"text",placeholder:"Main Receptionist",required:true},
      {key:"extension",label:"System extension",type:"system-extension",placeholder:"800",required:true},
      {key:"greeting",label:"Greeting prompt",type:"text",placeholder:"Thanks for calling..."},
      {key:"timeout",label:"No-input timeout (sec)",type:"number",placeholder:"8"}
    ]
  },
  "time-based": {
    label: "Time-based routing", group: "Routing & logic", color: "#7c6cf0",
    fields: [
      {key:"officeHours",label:"Office hours",type:"text",placeholder:"Mon-Fri 9:00-17:00"},
      {key:"breakHours",label:"Break hours",type:"text",placeholder:"Mon-Fri 12:00-13:00"}
    ]
  },
  "ring-group": {
    label: "Ring Group", group: "Routing & logic", color: "#7c6cf0",
    fields: [
      {key:"name",label:"Name",type:"text",placeholder:"Reception Team",required:true},
      {key:"extension",label:"System extension",type:"system-extension",placeholder:"801",required:true},
      {key:"members",label:"Members",type:"users",required:true},
      {key:"strategy",label:"Ring Type",type:"select",options:["Ring All","Prioritized Hunt"],required:true},
      {key:"timeout",label:"Ring Time (sec)",type:"number",placeholder:"20",min:1,required:true}
    ]
  },
  "queue": {
    label: "Call Queue", group: "Routing & logic", color: "#7c6cf0",
    fields: [
      {key:"name",label:"Name",type:"text",placeholder:"Customer Service",required:true},
      {key:"extension",label:"System extension",type:"system-extension",placeholder:"802",required:true},
      {key:"agents",label:"Agents",type:"users",required:true},
      {key:"strategy",label:"Queue Strategy",type:"select",options:["Ring All","Prioritized Hunt","Hunt Random Start","Round Robin","Longest Waiting","Least Talk Time","Fewest Answered"],required:true},
      {key:"ringTime",label:"Ring Time (sec)",type:"number",placeholder:"20",min:1,required:true},
      {key:"maxWait",label:"Max Queue Wait Time (sec)",type:"number",placeholder:"120",min:1,required:true},
      {key:"maxCallers",label:"Maximum Callers (0 = uncapped)",type:"number",placeholder:"0",min:0,required:true}
    ]
  },
  "forwarding": {
    label: "Forwarding rule", group: "Routing & logic", color: "#7c6cf0",
    fields: [{key:"destination",label:"Forward to",type:"text",placeholder:"61400111222"}]
  },
  "announcement": {
    label: "Announcement", group: "Media", color: "#12b0a3",
    fields: [{key:"message",label:"Prompt text",type:"text",placeholder:"Your call is important to us..."}]
  },
  "extension": {
    label: "Extension", group: "Destinations", color: "#3b82f6",
    fields: [{key:"ext",label:"User Extension",type:"user-extension",required:true}]
  },
  "voicemail": {
    label: "Voicemail", group: "Destinations", color: "#3b82f6",
    fields: [{key:"mailbox",label:"Mailbox Extension",type:"user-extension",required:true},{key:"email",label:"Voicemail Email (optional)",type:"email",placeholder:"voicemail@example.com"},{key:"greeting",label:"Greeting",type:"text",placeholder:"Default greeting"}]
  },
  "external-number": {
    label: "External number", group: "Destinations", color: "#3b82f6",
    fields: [{key:"number",label:"Phone number",type:"text",placeholder:"61400111222"}]
  },
  "hangup": {label:"Hang up",group:"Call control",color:"#ef4444",fields:[]}
});

export const callFlowGroups = ["Triggers","Routing & logic","Media","Destinations","Call control"];

let fallbackCounter = 0;
const fallbackId = prefix => `${prefix}-${Date.now().toString(36)}-${(++fallbackCounter).toString(36)}`;
export const flowId = (prefix="flow") => globalThis.crypto?.randomUUID ? `${prefix}-${globalThis.crypto.randomUUID()}` : fallbackId(prefix);

export function defaultNodeData(type) {
  if (type === "incoming-call") return {trunk:"",did:"",department:""};
  if (type === "ivr") return {name:"",extension:"",greeting:"",timeout:"8",options:[{id:flowId("opt"),digit:"1",label:"Option 1"}]};
  if (type === "ring-group") return {name:"",extension:"",members:"",strategy:"Ring All",timeout:"20"};
  if (type === "queue") return {name:"",extension:"",agents:"",strategy:"Ring All",ringTime:"20",maxWait:"120",maxCallers:"0"};
  if (type === "voicemail") return {mailbox:"",email:"",greeting:""};
  return {};
}

export function makeFlow(name="Main call flow") {
  return {id:flowId("flow"),name,nodes:[makeFlowNode("incoming-call",450,40)],edges:[]};
}

export function makeFlowNode(type,x=40,y=40) {
  if (!callFlowNodeTypes[type]) throw new Error(`Unknown call-flow block: ${type}`);
  return {id:flowId("node"),type,x,y,data:defaultNodeData(type)};
}

const scheduleOutputs = Object.freeze([
  {id:"office",label:"Office Hours",kind:"schedule"},
  {id:"break",label:"Break Hours",kind:"schedule"},
  {id:"after",label:"After Hours",kind:"schedule"},
  {id:"holiday",label:"Holidays",kind:"schedule"}
]);

export function outputsFor(node) {
  if (!node) return [];
  if (node.type === "ivr") return [...(node.data.options||[]).map(x=>({id:`opt-${x.id}`,label:`${x.digit||"?"} - ${x.label||"Untitled"}`,kind:"action"})),{id:"timeout",label:"No input",kind:"action"}];
  if (node.type === "time-based") return [...scheduleOutputs];
  if (node.type === "ring-group") return [{id:"no-answer",label:"No answer",kind:"action"}];
  if (node.type === "queue") return [{id:"timeout",label:"Timeout / overflow",kind:"action"}];
  if (node.type === "extension") return [{id:"answered",label:"Answered",kind:"action"},{id:"no-answer",label:"No answer",kind:"action"}];
  if (["voicemail","external-number","hangup"].includes(node.type)) return [];
  return [{id:"next",label:"Next",kind:"action"}];
}

const destinationFor = node => {
  if (!node) return null;
  if (node.type === "extension" && node.data.ext) return {type:"Extension",destination:String(node.data.ext)};
  if (node.type === "voicemail" && node.data.mailbox) return {type:"VoiceMail",destination:String(node.data.mailbox)};
  if (node.type === "external-number" && node.data.number) return {type:"External",destination:String(node.data.number)};
  if (node.type === "forwarding" && node.data.destination) return {type:"External",destination:String(node.data.destination)};
  if (node.type === "hangup") return {type:"None",destination:""};
  if (["ivr","ring-group","queue"].includes(node.type) && node.data.extension) return {type:"Extension",destination:String(node.data.extension),planned:!node.data.importedExisting};
  return null;
};

const nextNode = (flow,node,output) => {
  const edge = flow.edges.find(x=>x.from===node.id && x.fromOutput===output);
  return edge ? flow.nodes.find(x=>x.id===edge.to) : null;
};

export function inboundRuleFromFlow(flow,departments=[]) {
  const incoming = flow.nodes.filter(x=>x.type==="incoming-call");
  if (incoming.length !== 1) return {error:`${flow.name}: add exactly one Incoming call block.`};
  const start = incoming[0];
  if (!start.data.trunk) return {error:`${flow.name}: select an Aatrox trunk on the Incoming call block.`};
  const dids=splitExtensions(start.data.did);
  if (!dids.length) return {error:`${flow.name}: select at least one DID on the Incoming call block.`};
  const first = nextNode(flow,start,"next");
  if (!first) return {error:`${flow.name}: connect the Incoming call block to a destination.`};
  const requestedDepartment=String(start.data.department||"").trim();
  const department=requestedDepartment?(departments||[]).find(item=>item.Name===requestedDepartment||item.Number===requestedDepartment):null;
  if(requestedDepartment&&!department)return {error:`${flow.name}: department ${requestedDepartment} does not exist.`};
  let office,breakTime,after,holiday;
  if(first.type==="time-based"){
    office=destinationFor(nextNode(flow,first,"office"));
    breakTime=destinationFor(nextNode(flow,first,"break"));
    after=destinationFor(nextNode(flow,first,"after"));
    holiday=destinationFor(nextNode(flow,first,"holiday"));
    if(!office)return {error:`${flow.name}: Office Hours must connect directly to a supported destination.`};
    if(!after)return {error:`${flow.name}: After Hours must connect directly to a supported destination.`};
    breakTime ||= office;
    holiday ||= after;
  }else{
    office=breakTime=after=holiday=destinationFor(first);
    if(!office)return {error:`${flow.name}: the first block cannot be used as an inbound destination.`};
  }
  let rules,departmentHandling=null;
  if(department){
    if(!department.Number)return {error:`${flow.name}: department ${department.Name} has no GRPxxxx number.`};
    departmentHandling={departmentName:department.Name,departmentNumber:department.Number,OfficeHoursDestinationType:office.type,OfficeHoursDestination:office.destination,BreakTimeDestinationType:breakTime.type,BreakTimeDestination:breakTime.destination,OutOfOfficeHoursDestinationType:after.type,OutOfOfficeHoursDestination:after.destination,HolidaysDestinationType:holiday.type,HolidaysDestination:holiday.destination};
    rules=dids.map(did=>({Name:dids.length===1?flow.name:`${flow.name} - ${did}`,DID:did,Department:department.Name,DepartmentNumber:department.Number,OfficeHoursDestinationType:"Group",OfficeHoursDestination:department.Number,OutOfOfficeHoursDestinationType:"Group",OutOfOfficeHoursDestination:department.Number}));
  }else{
    rules=dids.map(did=>({Name:dids.length===1?flow.name:`${flow.name} - ${did}`,DID:did,OfficeHoursDestinationType:office.type,OfficeHoursDestination:office.destination,OutOfOfficeHoursDestinationType:after.type,OutOfOfficeHoursDestination:after.destination}));
  }
  return {trunk:start.data.trunk,rule:rules[0],rules,departmentHandling,plannedDestination:Boolean(office.planned||breakTime.planned||after.planned||holiday.planned),plannedSchedule:first.type==="time-based"&&!department};
}

export function applyCallFlows(config) {
  const copy=structuredClone(config);
  for(const trunk of copy.trunks||[])trunk.InboundRules=[];
  const errors=[],warnings=[];
  for(const flow of copy.callFlows||[]){
    const mapped=inboundRuleFromFlow(flow,copy.departments||[]);
    if(mapped.error){errors.push(mapped.error);continue}
    const trunk=(copy.trunks||[]).find(x=>x.Name===mapped.trunk);
    if(!trunk){errors.push(`${flow.name}: trunk ${mapped.trunk} does not exist.`);continue}
    const dids=assignedNumbersForTrunk(trunk);
    for(const rule of mapped.rules||[mapped.rule]){if(!dids.includes(rule.DID))errors.push(`${flow.name}: DID ${rule.DID} is not declared on trunk ${trunk.Name}.`);else trunk.InboundRules.push(rule)}
    if(mapped.departmentHandling){
      const department=(copy.departments||[]).find(item=>item.Name===mapped.departmentHandling.departmentName||item.Number===mapped.departmentHandling.departmentNumber);
      if(department)department.CallHandling={OfficeHoursDestinationType:mapped.departmentHandling.OfficeHoursDestinationType,OfficeHoursDestination:mapped.departmentHandling.OfficeHoursDestination,BreakTimeDestinationType:mapped.departmentHandling.BreakTimeDestinationType,BreakTimeDestination:mapped.departmentHandling.BreakTimeDestination,OutOfOfficeHoursDestinationType:mapped.departmentHandling.OutOfOfficeHoursDestinationType,OutOfOfficeHoursDestination:mapped.departmentHandling.OutOfOfficeHoursDestination,HolidaysDestinationType:mapped.departmentHandling.HolidaysDestinationType,HolidaysDestination:mapped.departmentHandling.HolidaysDestination};
    }
    if(mapped.plannedDestination)warnings.push(`${flow.name}: routes to generated IVR, queue or ring-group objects; validate the completed backup on a disposable PBX before production restore.`);
    if(mapped.plannedSchedule)warnings.push(`${flow.name}: time-based routing is being applied at trunk level because no department was selected.`);
  }
  return {config:copy,errors,warnings};
}
const splitExtensions = value => String(value||"").split(",").map(x=>x.trim()).filter(Boolean);
export function assignedNumbersForTrunk(trunk={}) {
  return [...new Set([String(trunk.ExternalNumber||"").trim(),...String(trunk.DIDNumbers||"").split(",").map(value=>value.trim())].filter(Boolean))];
}
export function validateCallFlowReferences(flows,extensions,extensionDigits) {
  const known=new Set((extensions||[]).map(x=>String(x.Number)));
  const planned=new Map();
  const dids=new Set();
  const errors=[];
  const warnings=[];
  for (const flow of flows||[]) {
    const seenInputs=new Set();
    const seenOutputs=new Set();
    for (const edge of flow.edges||[]) {
      if (seenInputs.has(edge.to)) errors.push(`${flow.name}: a block cannot have more than one incoming connector.`);
      seenInputs.add(edge.to);
      const outputKey=`${edge.from}:${edge.fromOutput}`;
      if (seenOutputs.has(outputKey)) errors.push(`${flow.name}: an output cannot connect to more than one block.`);
      seenOutputs.add(outputKey);
      if (!flow.nodes.some(x=>x.id===edge.from)||!flow.nodes.some(x=>x.id===edge.to)) errors.push(`${flow.name}: contains a connector to a missing block.`);
      const source=flow.nodes.find(x=>x.id===edge.from);
      if(source&&!outputsFor(source).some(output=>output.id===edge.fromOutput))errors.push(`${flow.name}: ${callFlowNodeTypes[source.type].label} has an unsupported output connector.`);
    }
    const incoming=flow.nodes.filter(x=>x.type==="incoming-call");
    if (incoming.length===1) {
      const selectedDids=splitExtensions(incoming[0].data.did);
      if(!selectedDids.length)errors.push(`${flow.name}: select at least one DID on the Incoming call block.`);
      for(const did of selectedDids){
        const key=`${incoming[0].data.trunk||""}:${did}`;
        if(dids.has(key)) errors.push(`${flow.name}: DID ${did} is already used by another flow on this trunk.`);
        dids.add(key);
      }
    }
    for (const node of flow.nodes||[]) {
      if (node.type==="extension" && node.data.ext && !known.has(String(node.data.ext))) errors.push(`${flow.name}: extension ${node.data.ext} is not in the user table.`);
      if (node.type==="extension" && !node.data.ext) errors.push(`${flow.name}: Extension requires a user selection.`);
      if (node.type==="voicemail" && node.data.mailbox && !known.has(String(node.data.mailbox))) warnings.push(`${flow.name}: voicemail ${node.data.mailbox} is not in the user table and must exist after installation.`);
      if (node.type==="voicemail" && !node.data.mailbox) errors.push(`${flow.name}: Voicemail requires a mailbox user selection.`);
      const selectedUsers=splitExtensions(node.data.members||node.data.agents);
      if(["ring-group","queue"].includes(node.type)){
        if(!node.data.importedExisting&&!selectedUsers.length)errors.push(`${flow.name}: ${callFlowNodeTypes[node.type].label} requires at least one ${node.type==="queue"?"agent":"member"}.`);
        if(new Set(selectedUsers).size!==selectedUsers.length)errors.push(`${flow.name}: ${callFlowNodeTypes[node.type].label} cannot contain duplicate ${node.type==="queue"?"agents":"members"}.`);
      }
      for (const member of selectedUsers) if (!known.has(member)) errors.push(`${flow.name}: member/agent ${member} is not in the user table.`);
      if (["ivr","ring-group","queue"].includes(node.type)&&node.data.extension) {
        const number=String(node.data.extension);
        const plan=extensionPlanFor(extensionDigits);
        if (plan&&!extensionMatchesPlan(number,extensionDigits)) errors.push(`${flow.name}: planned system extension ${number} must be ${extensionDigits} digits and between ${plan.minimum} and ${plan.maximum}.`);
        if (known.has(number)) errors.push(`${flow.name}: planned system extension ${number} conflicts with a user extension.`);
        if (!node.data.importedExisting && planned.has(number)) errors.push(`${flow.name}: planned system extension ${number} is already used by ${planned.get(number)}.`);
        if (!node.data.importedExisting) planned.set(number,`${callFlowNodeTypes[node.type].label} in ${flow.name}`);
      }
      if (["ivr","ring-group","queue"].includes(node.type)&&!node.data.extension) errors.push(`${flow.name}: ${callFlowNodeTypes[node.type].label} requires a system extension.`);
      if(node.type==="ivr"){
        if(!String(node.data.name||"").trim())errors.push(`${flow.name}: every Digital Receptionist requires a Name.`);
        const digits=new Set();
        for(const option of node.data.options||[]){
          const digit=String(option.digit||"");
          if(!/^[0-9]$/.test(digit))errors.push(`${flow.name}: every Digital Receptionist menu option must be a single digit from 0 to 9.`);
          else if(digits.has(digit))errors.push(`${flow.name}: Digital Receptionist menu option ${digit} is duplicated.`);
          digits.add(digit);
        }
      }
      if(node.type==="queue"){
        if(!String(node.data.name||"").trim())errors.push(`${flow.name}: every Call Queue requires a Name.`);
        if(!(Number(node.data.ringTime)>0))errors.push(`${flow.name}: Call Queue Ring Time must be greater than zero.`);
        if(!(Number(node.data.maxWait)>0))errors.push(`${flow.name}: Call Queue Max Queue Wait Time must be greater than zero.`);
        if(!Number.isInteger(Number(node.data.maxCallers))||Number(node.data.maxCallers)<0)errors.push(`${flow.name}: Call Queue Maximum Callers must be zero or a positive whole number.`);
      }
      if(node.type==="ring-group"){
        if(!String(node.data.name||"").trim())errors.push(`${flow.name}: every Ring Group requires a Name.`);
        if(!(Number(node.data.timeout)>0))errors.push(`${flow.name}: Ring Group Ring Time must be greater than zero.`);
      }
      if(node.type==="voicemail"&&node.data.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(node.data.email)))errors.push(`${flow.name}: Voicemail Email must be a valid email address.`);
    }
    const reachable=new Set();
    const walk=id=>{if(reachable.has(id))return;reachable.add(id);for(const edge of flow.edges||[])if(edge.from===id)walk(edge.to)};
    for (const start of incoming) walk(start.id);
    const orphan=flow.nodes.find(x=>x.type!=="incoming-call"&&!reachable.has(x.id));
    if(orphan) warnings.push(`${flow.name}: one or more blocks are not connected to the Incoming call path.`);
  }
  return {errors:[...new Set(errors)],warnings:[...new Set(warnings)]};
}

export function buildCallFlowCsv(flows) {
  const q=v=>`"${String(v??"").replaceAll('"','""')}"`;
  const rows=[["Flow","Block","System extension / DID","Configuration","Output","Next block"]];
  for (const flow of flows||[]) for (const node of flow.nodes||[]) {
    const identity=node.data.did||node.data.extension||node.data.ext||node.data.mailbox||node.data.number||"";
    const configuration=Object.entries(node.data||{}).filter(([k])=>!["did","extension","ext","mailbox","number","deleteAfterEmail"].includes(k)).map(([k,v])=>k==="options"?`options: ${(v||[]).map(option=>`${option.digit}=${option.label}`).join(", ")}`:`${k}: ${v}`).join("; ");
    const outgoing=(flow.edges||[]).filter(x=>x.from===node.id);
    if (!outgoing.length) rows.push([flow.name,callFlowNodeTypes[node.type]?.label||node.type,identity,configuration,"",""]);
    for (const edge of outgoing) rows.push([flow.name,callFlowNodeTypes[node.type]?.label||node.type,identity,configuration,outputsFor(node).find(x=>x.id===edge.fromOutput)?.label||edge.fromOutput,callFlowNodeTypes[flow.nodes.find(x=>x.id===edge.to)?.type]?.label||""]);
  }
  return rows.map(row=>row.map(q).join(",")).join("\r\n");
}

export const callFlowExchangeFormat="aatrox-3cx-call-flows";
export const callFlowExchangeVersion=2;

const limitedText=(value,max=5000)=>String(value??"").slice(0,max);
const safeNumber=value=>Math.max(0,Math.min(5000,Number.isFinite(Number(value))?Number(value):0));

function safeNodeData(node) {
  const definition=callFlowNodeTypes[node.type];
  const data={};
  for (const field of definition.fields||[]) data[field.key]=field.type==="toggle"?(node.data?.[field.key]===true||node.data?.[field.key]==="true"):limitedText(node.data?.[field.key]);
  if (definition.dynamicOptions) data.options=(node.data?.options||[]).slice(0,20).map(option=>({id:limitedText(option.id,150),digit:limitedText(option.digit,1),label:limitedText(option.label,120)}));
  return data;
}

export function createCallFlowDocument(flows) {
  return {
    format:callFlowExchangeFormat,
    version:callFlowExchangeVersion,
    flows:(flows||[]).map(flow=>({
      id:limitedText(flow.id,150),
      name:limitedText(flow.name,120),
      nodes:(flow.nodes||[]).map(node=>({id:limitedText(node.id,150),type:node.type,x:safeNumber(node.x),y:safeNumber(node.y),data:safeNodeData(node)})),
      edges:(flow.edges||[]).map(edge=>({id:limitedText(edge.id,150),from:limitedText(edge.from,150),fromOutput:limitedText(edge.fromOutput,180),to:limitedText(edge.to,150)}))
    }))
  };
}

function rawFlowsFromDocument(document) {
  if (document?.format===callFlowExchangeFormat) {
    if (![1,callFlowExchangeVersion].includes(Number(document.version))) throw new Error(`Unsupported call-flow file version: ${document.version}.`);
    if (!Array.isArray(document.flows)) throw new Error("The call-flow file does not contain a flows array.");
    return document.flows;
  }
  if (Array.isArray(document?.callFlows)) return document.callFlows;
  if (Array.isArray(document?.nodes)&&Array.isArray(document?.edges)) return [document];
  throw new Error("This is not a supported 3CX call-flow file.");
}

export function parseCallFlowDocument(input) {
  let document;
  try { document=typeof input==="string"?JSON.parse(input):input; }
  catch { throw new Error("The selected file is not valid JSON."); }
  const rawFlows=rawFlowsFromDocument(document);
  if (!rawFlows.length) throw new Error("The call-flow file contains no flows.");
  if (rawFlows.length>100) throw new Error("A call-flow file cannot contain more than 100 flows.");
  return rawFlows.map((rawFlow,flowIndex)=>{
    if (!rawFlow||!Array.isArray(rawFlow.nodes)||!Array.isArray(rawFlow.edges)) throw new Error(`Flow ${flowIndex+1} is missing its nodes or edges.`);
    if (rawFlow.nodes.length>500) throw new Error(`Flow ${flowIndex+1} contains more than 500 blocks.`);
    if (rawFlow.edges.length>2000) throw new Error(`Flow ${flowIndex+1} contains more than 2,000 connectors.`);
    const flow={id:flowId("flow"),name:limitedText(rawFlow.name||`Imported call flow ${flowIndex+1}`,120),nodes:[],edges:[]};
    const nodeIds=new Map();
    const optionIds=new Map();
    for (const rawNode of rawFlow.nodes) {
      const oldId=limitedText(rawNode?.id,150);
      if (!oldId) throw new Error(`${flow.name}: every block requires an ID.`);
      if (nodeIds.has(oldId)) throw new Error(`${flow.name}: duplicate block ID ${oldId}.`);
      if (!callFlowNodeTypes[rawNode.type]) throw new Error(`${flow.name}: unsupported block type ${rawNode.type||"unknown"}.`);
      const node=makeFlowNode(rawNode.type,safeNumber(rawNode.x??rawNode.position?.x),safeNumber(rawNode.y??rawNode.position?.y));
      const definition=callFlowNodeTypes[node.type];
      node.data={...defaultNodeData(node.type)};
      for (const field of definition.fields||[]) if(rawNode.data?.[field.key]!==undefined)node.data[field.key]=field.type==="toggle"?(rawNode.data[field.key]===true||rawNode.data[field.key]==="true"):limitedText(rawNode.data[field.key]);
      if (definition.dynamicOptions) {
        const rawOptions=Array.isArray(rawNode.data?.options)?rawNode.data.options:[];
        if (rawOptions.length>20) throw new Error(`${flow.name}: an IVR cannot contain more than 20 menu options.`);
        node.data.options=rawOptions.map((option,index)=>{
          const oldOptionId=limitedText(option?.id||`option-${index}`,150);
          const newOptionId=flowId("opt");
          optionIds.set(`${oldId}:${oldOptionId}`,newOptionId);
          const digit=limitedText(option?.digit,2);
          if(digit&&!/^[0-9]$/.test(digit))throw new Error(`${flow.name}: Digital Receptionist menu options must use one digit from 0 to 9.`);
          return {id:newOptionId,digit,label:limitedText(option?.label,120)};
        });
      }
      nodeIds.set(oldId,node.id);
      flow.nodes.push(node);
    }
    if(flow.nodes.filter(node=>node.type==="incoming-call").length!==1)throw new Error(`${flow.name}: every call flow must contain exactly one Incoming call block.`);
    const usedInputs=new Set(),usedOutputs=new Set();
    for (const rawEdge of rawFlow.edges) {
      const from=nodeIds.get(limitedText(rawEdge?.from,150)),to=nodeIds.get(limitedText(rawEdge?.to,150));
      if (!from||!to) throw new Error(`${flow.name}: a connector references a missing block.`);
      const source=flow.nodes.find(node=>node.id===from);
      const oldSourceId=limitedText(rawEdge.from,150);
      let fromOutput=limitedText(rawEdge.fromOutput,180);
      if(source.type==="queue"&&fromOutput==="overflow")fromOutput="timeout";
      if(source.type==="ring-group"&&fromOutput==="answered")continue;
      if(source.type==="queue"&&fromOutput==="answered")continue;
      if (fromOutput.startsWith("opt-")) {
        const mapped=optionIds.get(`${oldSourceId}:${fromOutput.slice(4)}`);
        if (!mapped) throw new Error(`${flow.name}: a connector references a missing IVR option.`);
        fromOutput=`opt-${mapped}`;
      }
      if (!outputsFor(source).some(output=>output.id===fromOutput)) throw new Error(`${flow.name}: connector output ${fromOutput||"unknown"} is not valid for ${callFlowNodeTypes[source.type].label}.`);
      const outputKey=`${from}:${fromOutput}`;
      if (usedOutputs.has(outputKey)) throw new Error(`${flow.name}: an output is connected more than once.`);
      if (usedInputs.has(to)) throw new Error(`${flow.name}: a block has more than one incoming connector.`);
      usedOutputs.add(outputKey);usedInputs.add(to);
      flow.edges.push({id:flowId("edge"),from,fromOutput,to});
    }
    return flow;
  });
}
