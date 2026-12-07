import {isFlowRoot,nativeDidRuleId} from './live-flow-model.js?v=0.29.1-preview9.3c4';
const str=v=>String(v??'');
export const technicalKinds=new Set(['trunks','dids','rules']);
export function componentAllowed(n){
 return !!n&&!technicalKinds.has(n.kind)&&(isFlowRoot(n)||n.kind==='users'||(n.kind==='terminal'&&['Voicemail','External','EndCall','None configured','RepeatPrompt','CallByName'].includes(n.row?.type)));
}
export function entryAllowed(n){
 return componentAllowed(n)&&!(n.kind==='terminal'&&['RepeatPrompt','CallByName','None configured'].includes(n.row?.type));
}
export function buildInboundCatalogue(graph,collections){
 const flows=new Map(),review=[],unassigned=[];
 const complete=['trunks','rules','departments'].every(k=>collections[k]?.status==='ok');
 const native=new Map((collections.nativeDids?.rows||[]).map(d=>[JSON.stringify([d.TrunkId,d.Number]),d]));
 const incoming=new Map();
 for(const e of graph.edges){if(!incoming.has(e.from))incoming.set(e.from,[]);incoming.get(e.from).push(e);}
 function flow(n){
  if(!flows.has(n.id))flows.set(n.id,{id:n.id,entryId:n.id,name:n.label,number:n.number,kind:n.kind,department:n.kind==='departments',dids:[]});
  return flows.get(n.id);
 }
 for(const n of graph.nodes.values())if(n.kind==='departments')flow(n);
 for(const t of graph.nodes.values())if(t.kind==='trunks'){
  const nativeRows=(collections.nativeDids?.rows||[]).filter(d=>d.TrunkId===t.row.Id);
  const numbers=new Set([...(t.row.DidNumbers||[]),t.row.ExternalNumber,...nativeRows.map(d=>d.Number)].filter(n=>typeof n==='string'&&n));
  const rules=(incoming.get(t.id)||[]).map(e=>graph.nodes.get(e.to)).filter(n=>n?.kind==='rules'&&!n.row.nativeDid);
  for(const number of numbers){
   const d={key:JSON.stringify([t.id,number]),number,trunkId:t.id,trunkName:t.label,ruleIds:[]};
   const nativeRow=native.get(JSON.stringify([t.row.Id,number]));
   const explicitNative=!!nativeRow&&Object.hasOwn(nativeRow,'RoutingRule');
   let exact=rules.filter(n=>['BasedOnDID',6].includes(n.row.Condition)&&n.row.Data===number);
   d.ruleIds=exact.map(n=>n.id);
   if(explicitNative){
    d.source='Native DID assignment';
    if(nativeRow.RoutingRule===null){
     (exact.length?review:unassigned).push({...d,reason:exact.length?'Native DID has no assignment but legacy rule exists':'No native DID assignment; trunk default may apply'});continue;
    }
    const n=graph.nodes.get(nativeDidRuleId(t.row.Id,number));
    if(!n){review.push({...d,reason:'Native DID relationship could not be resolved'});continue;}
    exact=[n];d.ruleIds=[n.id];
   }else{
    d.source='Exact rule fallback';
    if(!complete){review.push({...d,reason:'Incomplete trunk or rule inventory'});continue;}
    if(exact.length!==1){
     const defaults=rules.filter(n=>['ForwardAll',4].includes(n.row.Condition));
     const defaultEntry=defaults.length===1?(incoming.get(defaults[0].id)||[]).find(e=>e.label==='Office hours'):null;
     const defaultNode=defaultEntry&&graph.nodes.get(defaultEntry.to);
     (exact.length?review:unassigned).push({...d,reason:exact.length?'Multiple exact inbound rules':'No exact DID rule; '+(defaultNode?'configured trunk default: '+defaultNode.label:'default or pattern routing may apply')});continue;
    }
   }
   const rule=exact[0],edges=incoming.get(rule.id)||[],office=edges.filter(e=>e.label==='Office hours'),active=edges.filter(e=>e.kind==='route');
   const target=office.length===1?graph.nodes.get(office[0].to):null;
   if(!entryAllowed(target)){
    review.push({...d,reason:'Entry destination unresolved or outside onboarding scope'});continue;
   }
   // Never collapse active time overrides to a misleading single entry.
   if(active.some(e=>e.to!==target.id)||['OutOfOfficeHoursDestination','HolidaysDestination'].some((key,i)=>{
    const flag=i===0?'AlterDestinationDuringOutOfOfficeHours':'AlterDestinationDuringHolidays';
    return rule.row[flag]===true&&!edges.some(e=>e.label===(i===0?'Out of office':'Holidays')&&e.kind==='route');
   })){
    if(!explicitNative){review.push({...d,reason:'Inbound rule has distinct or unresolved time-based routing'});continue;}
    d.warning='Native office-hours assignment; distinct or unresolved time-based routing requires review';
   }
   flow(target).dids.push(d);
  }
 }
 for(const d of native.values())if(!graph.nodes.has('trunks:'+d.TrunkId))review.push({key:JSON.stringify(['trunks:'+d.TrunkId,d.Number]),number:d.Number,trunkId:'trunks:'+d.TrunkId,trunkName:'Trunk '+d.TrunkId,reason:'Native DID references a trunk not in discovery'});
 const list=[...flows.values()].sort((a,b)=>Number(b.department)-Number(a.department)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 return {flows:list,review,unassigned,complete};
}
export function componentGraph(graph){
 const nodes=new Map([...graph.nodes].filter(([,n])=>!technicalKinds.has(n.kind)));
 return {nodes,edges:graph.edges.filter(e=>nodes.has(e.from)&&nodes.has(e.to))};
}
