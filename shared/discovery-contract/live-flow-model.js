import {resolveDepartmentDestination} from './live-department-destination.js?v=0.29.1-preview9.3c4';
// Pure graph projection. Never infer a call route from department membership.
const str=x=>String(x??'');
const names={nativeDids:'Native DID assignments',dids:'DIDs',trunks:'SIP trunks',rules:'Inbound rules',ivrs:'Digital receptionists',ringGroups:'Ring groups',queues:'Queues',departments:'Departments',users:'Extensions',peers:'Other destinations'};
const types={dids:'DID',trunks:'Trunk',rules:'Inbound rule',ivrs:'IVR',ringGroups:'Ring group',queues:'Queue',departments:'Department',users:'Extension',peers:'Destination'};
const routeFields={OfficeRoute:'Office hours',OutOfOfficeRoute:'Out of office',BreakRoute:'Break time',HolidaysRoute:'Holidays'};
const peerTypes=['None','Extension','Queue','RingGroup','IVR','Fax','Conference','SpecialMenu','Parking','ExternalLine','Group','RoutePoint'];
const destTypes=['None','VoiceMail','Extension','Queue','RingGroup','IVR','External','Fax','Boomerang','Deflect','VoiceMailOfDestination','Callback','RoutePoint','ProceedWithNoExceptions'];
const ivrTypes=['EndCall','Extension','RingGroup','Queue','IVR','VoiceMail','CallByName','RepeatPrompt','CustomInput'];
const kindFor={Extension:'users',Queue:'queues',RingGroup:'ringGroups',IVR:'ivrs',Group:'departments',ExternalLine:'trunks'};
const normalize=(value,values)=>typeof value==='number'?values[value]||String(value):str(value);
export {names as collectionNames};
export const nativeDidRuleId=(trunkId,number)=>'native-did-rule:'+JSON.stringify([trunkId,number]);
export const ACCEPT_ANYWAY_LABEL='Accept Anyway';
export function isAcceptAnyway(value){return normalize(value?.To,destTypes)==='ProceedWithNoExceptions';}
export function inlineRouting(node){
  const row=node?.row||{},result=[];
  for(const [field,label] of Object.entries(routeFields)){
    if(isAcceptAnyway(row[field]?.Route))result.push({field,label,value:row[field].Route});
  }
  for(const [field,label] of [['OfficeHoursDestination','Office hours'],['OutOfOfficeHoursDestination','Out of office'],['HolidaysDestination','Holidays'],['ForwardNoAnswer',node?.kind==='queues'?'No answer / overflow':'No answer']]){
    if(isAcceptAnyway(row[field]))result.push({field,label,value:row[field]});
  }
  return result;
}
export const rootKinds=['trunks','dids','rules','departments','ivrs','ringGroups','queues'];
export const isFlowRoot=n=>!!n&&rootKinds.includes(n.kind)&&!(n.kind==='ivrs'&&n.row.IVRType!=null&&!['Default',0].includes(n.row.IVRType));
export const isUnsupportedPeer=t=>['Fax','Conference','SpecialMenu','Parking','RoutePoint'].includes(t);
export function canvasFit(layout,width,height,padding=20){
  if(!layout||width<=0||height<=0)return {zoom:1,x:0,y:0};
  const z=Math.max(.01,Math.min(1.25,Math.max(1,width-padding*2)/layout.width,Math.max(1,height-padding*2)/layout.height));
  return {zoom:z,x:(width-layout.width*z)/2,y:(height-layout.height*z)/2};
}
export function canvasZoom(view,next,anchorX,anchorY){
  const z=Math.max(.01,Math.min(2.5,next)),ratio=z/view.zoom;
  return {zoom:z,x:anchorX-(anchorX-view.x)*ratio,y:anchorY-(anchorY-view.y)*ratio};
}
export function canvasPan(view,dx,dy){return {...view,x:view.x+dx,y:view.y+dy};}

export function buildGraph(collections){
  const nodes=new Map(),edges=[],byNumber=new Map(),byId=new Map();
  const add=(id,kind,label,number='',row={})=>{
    const n={id,kind,label,number:str(number),row};nodes.set(id,n);return n;
  };
  const link=(from,to,label,kind='route')=>{if(to&&nodes.has(to)&&!edges.some(e=>e.from===from&&e.to===to&&e.label===label&&e.kind===kind))edges.push({from,to,label,kind});};
  for(const [kind,source] of Object.entries(collections||{})){
    if(!names[kind])continue;
    for(const row of source.rows||[]){
      if(kind==='peers'||kind==='nativeDids')continue;
      const label=kind==='trunks'?row.Gateway?.Name||row.ExternalNumber||'SIP trunk':kind==='users'?[row.FirstName,row.LastName].filter(Boolean).join(' '):row.Name||row.RuleName||row.Data;
      const n=add(kind+':'+row.Id,kind,label||types[kind],row.Number||row.ExternalNumber||row.Data,row);
      if(kind!=='rules'){
        byId.set(kind+':'+row.Id,n.id);
        if(row.Number){const key=kind+':'+row.Number;byNumber.set(key,[...(byNumber.get(key)||[]),n.id]);}
      }
    }
  }
  for(const row of collections.peers?.rows||[]){
    const type=normalize(row.Type,peerTypes),kind=kindFor[type];
    if(kind&&(byNumber.get(kind+':'+row.Number)||[]).length)continue;
    if(type==='None'||!row.Number)continue;
    const n=add('peers:'+row.Id,'peers',row.Name||type,row.Number,{...row,unsupported:isUnsupportedPeer(type)});
    const key='peer:'+type+':'+row.Number;byNumber.set(key,[...(byNumber.get(key)||[]),n.id]);
  }
  for(const d of collections.nativeDids?.rows||[]){
    if(!d.RoutingRule||!nodes.has('trunks:'+d.TrunkId))continue;
    const id=nativeDidRuleId(d.TrunkId,d.Number),row={...d.RoutingRule,TrunkDN:{Id:d.TrunkId},nativeDid:true};
    add(id,'rules',row.RuleName||d.Number,d.Number,row);
  }
  const terminal=(type,number='',label='')=>{
    const id='terminal:'+type+':'+number;
    if(!nodes.has(id))add(id,'terminal',label||type,number,{type});
    return id;
  };
  function resolve(type,number,name='',peer=''){
    type=str(type);number=str(number);peer=str(peer);
    const department=resolveDepartmentDestination({To:type,Type:peer,Number:number},collections.departments?.rows||[]);
    if(department){
      const matches=byNumber.get('departments:'+number)||[];
      if(matches.length===1&&!(byNumber.get('users:'+number)||[]).length)return matches[0];
    }
    if(isUnsupportedPeer(peer)||isUnsupportedPeer(type)||['Boomerang','Deflect','CustomInput','Callback','ProceedWithNoExceptions'].includes(type))
      return terminal('Outside scope '+(isUnsupportedPeer(peer)?peer:type),number,'Outside onboarding scope: '+(name||(isUnsupportedPeer(peer)?peer:type)));
    if(type==='None')return terminal('None configured','','None configured');
    if(['EndCall','RepeatPrompt','CallByName','CustomInput','Callback','ProceedWithNoExceptions'].includes(type))return terminal(type,number,type==='EndCall'?'End call':type==='RepeatPrompt'?'Repeat prompt':type);
    if(type==='VoiceMail'||type==='VoiceMailOfDestination')return terminal('Voicemail',number,'Voicemail');
    if(['External','Deflect','Boomerang'].includes(type))return terminal(type,number,type==='External'?'External number':type);
    const groupMatch=byNumber.get('departments:'+number)||[];
    const groupAlias=type==='Extension'&&['','None','Extension'].includes(peer)&&/^GRP[0-9]+$/i.test(number)&&groupMatch.length===1&&!(byNumber.get('users:'+number)||[]).length;
    const kind=peer==='Group'||groupAlias?'departments':kindFor[type]||kindFor[peer];
    const found=kind&&number?byNumber.get(kind+':'+number)||[]:[];
    if(found.length===1){
      const n=nodes.get(found[0]);
      if(n.kind==='ivrs'&&!isFlowRoot(n))return terminal('Outside scope IVR',number,'Outside onboarding scope: '+n.label);
      return found[0];
    }
    const other=number?byNumber.get('peer:'+(peer||type)+':'+number)||[]:[];
    if(!found.length&&other.length===1){
      const n=nodes.get(other[0]);
      return n.row.unsupported?terminal('Outside scope '+peer,number,'Outside onboarding scope: '+n.label):other[0];
    }
    return terminal('Unresolved '+(type||'destination'),number,name?'Unresolved: '+name:'Unresolved '+(type||'destination'));
  }
  function dest(from,value,label,kind='route'){
    if(!value||typeof value!=='object'||value.To==null)return;
    if(isAcceptAnyway(value))return; // Preserve original config, omit visual destination.
    const type=normalize(value.To,destTypes);
    link(from,resolve(type,['External','Deflect','Boomerang'].includes(type)?value.External||value.Number:value.Number,value.Name,normalize(value.Type,peerTypes)),label,kind);
  }
  for(const node of [...nodes.values()]){
    const {id,kind,row}=node;
    if(kind==='rules'){
      const trunk=row.TrunkDN,tid=trunk&&byId.get('trunks:'+trunk.Id);
      const candidates=trunk?.Number?byNumber.get('trunks:'+trunk.Number)||[]:[];
      if(tid)link(tid,id,'Inbound rule');
      else if(candidates.length===1)link(candidates[0],id,'Inbound rule');
      dest(id,row.OfficeHoursDestination,'Office hours');
      dest(id,row.OutOfOfficeHoursDestination,'Out of office'+(row.AlterDestinationDuringOutOfOfficeHours===false?' (override off)':''),row.AlterDestinationDuringOutOfOfficeHours===false?'inactive':'route');
      dest(id,row.HolidaysDestination,'Holidays'+(row.AlterDestinationDuringHolidays===false?' (override off)':''),row.AlterDestinationDuringHolidays===false?'inactive':'route');
    }
    if(kind==='ivrs'&&isFlowRoot(node)){
      for(const f of row.Forwards||[])link(id,resolve(normalize(f.ForwardType,ivrTypes),f.ForwardDN,'',normalize(f.PeerType,peerTypes)),'Key '+str(f.Input));
      if(row.TimeoutForwardType!=null)link(id,resolve(normalize(row.TimeoutForwardType,ivrTypes),row.TimeoutForwardDN,'',normalize(row.TimeoutForwardPeerType,peerTypes)),'No input'+(row.Timeout!=null?' ('+row.Timeout+'s)':''));
      if(row.InvalidKeyForwardDN)link(id,terminal('Unresolved invalid key',row.InvalidKeyForwardDN,'Invalid key destination'),'Invalid key');
    }
    if(kind==='queues'||kind==='ringGroups'){
      dest(id,row.ForwardNoAnswer,kind==='queues'?'No answer / overflow':'No answer');
      for(const m of (kind==='queues'?row.Agents:row.Members)||[])link(id,resolve('Extension',m.Number,m.Name),kind==='queues'?'Agent':'Member','membership');
    }
    for(const [field,label] of Object.entries(routeFields))if(isFlowRoot(node)&&row[field]?.Route)dest(id,row[field].Route,label);
  }
  for(const trunk of [...nodes.values()].filter(n=>n.kind==='trunks')){
    for(const did of new Set((trunk.row.DidNumbers||[]).filter(v=>typeof v==='string'&&v))){
      const id='did:'+trunk.id+':'+did;
      add(id,'dids',did,did,{trunk:trunk.label,trunkNumber:trunk.number});
      for(const edge of edges.filter(e=>e.from===trunk.id&&nodes.get(e.to)?.kind==='rules')){
        const rule=nodes.get(edge.to).row;
        if(!rule.nativeDid&&(rule.Condition==='BasedOnDID'||rule.Condition===6)&&str(rule.Data)===did)link(id,edge.to,'Exact DID match');
      }
    }
  }
  return {nodes,edges};
}
// Rooted, bounded layered graph. Preserve loops as edges; never recurse indefinitely.
export function graphLayout(graph,root,maxNodes=70,maxDepth=5,includeMembers=false){
  const visibleEdges=graph.edges.filter(e=>includeMembers||e.kind!=='membership');
  const depth=new Map([[root,0]]),queue=[root];let truncated=false;
  for(let i=0;i<queue.length;i++){
    const from=queue[i],d=depth.get(from);
    for(const e of visibleEdges.filter(e=>e.from===from)){
      if(depth.has(e.to))continue;
      if(d>=maxDepth||queue.length>=maxNodes){truncated=true;continue;}
      depth.set(e.to,d+1);queue.push(e.to);
    }
  }
  const layers=[];for(const id of queue)(layers[depth.get(id)]??=[]).push(id);
  const widest=Math.max(1,...layers.map(x=>x.length)),width=Math.max(320,widest*240+112),height=Math.max(132,layers.length*166+36);
  const positioned=layers.flatMap((layer,d)=>layer.map((id,i)=>({...graph.nodes.get(id),x:(width-layer.length*240)/2+i*240+12,y:24+d*166,w:216,h:70})));
  return {nodes:positioned,edges:visibleEdges.filter(e=>depth.has(e.from)&&depth.has(e.to)),width,height,truncated};
}
