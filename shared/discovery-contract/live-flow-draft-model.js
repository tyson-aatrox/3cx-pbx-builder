import {graphLayout,isFlowRoot,inlineRouting} from './live-flow-model.js?v=0.29.1-preview9.3c4';
export const blockTypes=Object.freeze({
  trunks:'SIP trunk',dids:'Inbound DID',rules:'Inbound rule',departments:'Department',
  ivrs:'Digital Receptionist',ringGroups:'Ring Group',queues:'Call Queue',pagingGroups:'Paging Group',users:'User',prompts:'Prompt',
  voicemail:'Voicemail',external:'External number',hangup:'End Call'
});
const copy=x=>structuredClone(x);
const routeLabels={prompts:['After prompt'],trunks:['Inbound rule'],dids:['DID route'],rules:['Office hours','Out of office','Holidays'],departments:['Office hours','Out of office','Break time','Holidays'],ivrs:[...Array.from({length:10},(_,i)=>'Key '+i),'Key *','Key #','No input','Invalid key','Out of office','Break time','Holidays'],ringGroups:['No answer','Out of office','Break time','Holidays'],queues:['No answer / overflow','Out of office','Break time','Holidays']};
export function defaultDigitalReceptionistSettings(){
 return {description:'',welcomePrompt:'',repeatOnInvalid:true,timeoutSeconds:8,menuOptions:[{digit:'1',label:'Option 1'}]};
}
export function defaultRingGroupSettings(kind='ringGroups'){
 return {departmentId:'',strategy:kind==='pagingGroups'?'paging':'ring-all',ringSeconds:20,memberIds:[]};
}
export function defaultPromptSettings(){return {script:'',audioReference:''};}
export function defaultCallQueueSettings(){
 return {
  description:'',departmentId:'',strategy:'ring-all',ringSeconds:30,maxWaitSeconds:1800,agentAvailabilityNotes:'',
  maxCallers:null,memberIds:[],introPrompt:'',playIntroInFull:false,musicOnHold:'',
  comfortPromptsEnabled:false,comfortPromptIntervalSeconds:60,
  announcementMode:'none',announcementIntervalSeconds:60,wrapUpSeconds:null,slaSeconds:null
 };
}
export function outputs(node){
 if(node?.kind==='ivrs'&&!node.imported&&Array.isArray(node.row?.menuOptions)){
  return [...node.row.menuOptions.map(o=>'Key '+o.digit),'No input','Invalid input','Out of office','Break time','Holidays'];
 }
 return routeLabels[node?.kind==='pagingGroups'?'ringGroups':node?.kind]||[];
}
export function slot(label){return String(label).replace(/ \(override off\)$/,'').replace(/^(No input) \(\d+s\)$/,'$1').replace(/^Exact DID match$/,'DID route')}
export function canSource(node){return !!node&&outputs(node).length>0&&(!node.imported||isFlowRoot(node))}
export function canTarget(node){
  if(!node)return false;
  if(node.kind==='terminal')return ['Voicemail','External','EndCall','RepeatPrompt','CallByName'].includes(node.row?.type);
  if(node.kind==='ivrs'&&node.imported&&!isFlowRoot(node))return false;
  return ['rules','departments','ivrs','ringGroups','queues','pagingGroups','users','prompts','voicemail','external','hangup'].includes(node.kind);
}
// Shared by the dropdown, canvas drop, and draft mutation.
export function connectionError(doc,from,to,label){
  const source=doc.nodes.find(n=>n.id===from),target=doc.nodes.find(n=>n.id===to);
  if(!canSource(source)||!canTarget(target)||!outputs(source).includes(label))return 'Choose a supported source, output and destination.';
  if(from===to)return 'A block cannot connect to itself.';
  if(source.kind==='trunks'&&target.kind!=='rules')return 'A trunk connects to an inbound rule.';
  if(target.kind==='rules'&&!['trunks','dids'].includes(source.kind))return 'Inbound rules must be reached from a trunk or DID.';
  if(source.kind==='dids'&&target.kind==='rules'&&label!=='DID route')return 'Choose DID route.';
  if(doc.edges.some(e=>e.from===from&&slot(e.label)===label&&e.kind!=='membership'))return 'This output already has a destination. Disconnect it first.';
  return '';
}
export function inlineRouteSettings(doc,node){
  return inlineRouting(node).map(r=>({...r,overridden:doc.edges.some(e=>e.from===node.id&&slot(e.label)===r.label&&e.kind!=='membership')}));
}
export function connectionOptions(doc,from,to){
  const source=doc.nodes.find(n=>n.id===from);
  return outputs(source).filter(label=>!connectionError(doc,from,to,label));
}
export function freeOutputs(doc,id){
  const node=doc.nodes.find(n=>n.id===id);
  return canSource(node)?outputs(node).filter(label=>!doc.edges.some(e=>e.from===id&&slot(e.label)===label&&e.kind!=='membership')):[];
}
export function seedDraft(graph,root){
  if(!root||!graph?.nodes.has(root))return {nodes:[],edges:[],truncated:false};
  const l=graphLayout(graph,root,70,5,false);
  return {nodes:l.nodes.map(n=>({...copy(n),imported:true})),edges:l.edges.map(e=>({...copy(e),imported:true})),truncated:l.truncated};
}
export function draftBounds(doc){
  if(!doc.nodes.length)return {minX:0,minY:0,width:400,height:250};
  const minX=Math.min(...doc.nodes.map(n=>n.x))-60,minY=Math.min(...doc.nodes.map(n=>n.y))-60;
  return {minX,minY,width:Math.max(...doc.nodes.map(n=>n.x+n.w))+60-minX,height:Math.max(...doc.nodes.map(n=>n.y+n.h))+60-minY};
}
export function draftLayout(doc){
  const out=copy(doc),ids=new Set(out.nodes.map(n=>n.id)),indegree=new Map(out.nodes.map(n=>[n.id,0]));
  const edges=out.edges.filter(e=>e.kind!=='membership'&&ids.has(e.from)&&ids.has(e.to));
  for(const e of edges)indegree.set(e.to,indegree.get(e.to)+1);
  const level=new Map(),queue=out.nodes.filter(n=>indegree.get(n.id)===0).map(n=>n.id);
  for(const id of queue)level.set(id,0);
  // Kahn ordering; cycles get a separate layer rather than repeatedly walking them.
  for(let i=0;i<queue.length;i++)for(const e of edges.filter(e=>e.from===queue[i])){
    level.set(e.to,Math.max(level.get(e.to)||0,(level.get(e.from)||0)+1));
    indegree.set(e.to,indegree.get(e.to)-1);if(indegree.get(e.to)===0)queue.push(e.to);
  }
  const cycleLevel=Math.max(0,...level.values())+1,counts=new Map();
  for(const n of out.nodes){
    const d=queue.includes(n.id)?level.get(n.id)||0:cycleLevel,i=counts.get(d)||0;
    counts.set(d,i+1);n.x=40+i*260;n.y=40+d*160;
  }
  return out;
}
export function draftChanges(base,doc){
  const a=new Map(base.nodes.map(n=>[n.id,n])),b=new Map(doc.nodes.map(n=>[n.id,n]));
  const key=e=>JSON.stringify([e.from,e.to,e.label,e.kind]);
  const ae=new Set(base.edges.map(key)),be=new Set(doc.edges.map(key));
  return {
    added:doc.nodes.filter(n=>!a.has(n.id)).length,
    removed:base.nodes.filter(n=>!b.has(n.id)).length,
    moved:doc.nodes.filter(n=>a.has(n.id)&&(n.x!==a.get(n.id).x||n.y!==a.get(n.id).y)).length,
    edited:doc.nodes.filter(n=>a.has(n.id)&&(n.label!==a.get(n.id).label||n.number!==a.get(n.id).number||JSON.stringify(n.row)!==JSON.stringify(a.get(n.id).row))).length,
    routesAdded:[...be].filter(k=>!ae.has(k)).length,
    routesRemoved:[...ae].filter(k=>!be.has(k)).length,
    ...(Object.hasOwn(doc,'entryId')?{entryChanged:Number(base.entryId!==doc.entryId)}:{})
  };
}
let componentSerial=0;
export function createDraftHistory(initial,namespace=""){
  let current=copy(initial),base=copy(initial),past=[],future=[],serial=0;
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function commit(next){
    // Discovery editor includes the entry in its undoable working document.
    // Persisted canvas data still uses the separate flow-level entryId field.
    if(Object.hasOwn(current,'entryId')){
      next=copy(next);
      if(!Object.hasOwn(next,'entryId'))next.entryId=current.entryId;
      if(next.entryId&&!next.nodes.some(n=>n.id===next.entryId))next.entryId='';
      if(!current.nodes.length&&next.nodes.length&&!next.entryId)next.entryId=next.nodes[0].id;
    }
    if(equal(current,next))return false;
    past.push(copy(current));if(past.length>60)past.shift();
    current=copy(next);future=[];return true;
  }
  function mutate(fn){const next=copy(current);fn(next);return commit(next)}
  const find=(d,id)=>d.nodes.find(n=>n.id===id);
  return {
    get doc(){return copy(current)},get baseline(){return copy(base)},
    get dirty(){return !equal(current,base)},get canUndo(){return past.length>0},get canRedo(){return future.length>0},
    changes:()=>draftChanges(base,current),
    importDocument(next){return commit(next)},
    setEntry(id){if(!Object.hasOwn(current,'entryId')||id!==''&&!find(current,id))throw Error('Choose a block on the canvas.');return mutate(d=>{d.entryId=id})},
    add(kind,x,y,existing=null){
      if(current.nodes.length>=100)throw Error('Draft limited to 100 blocks.');
      if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('Invalid block position.');
      if(existing){
        if(!isFlowRoot(existing)&&!canTarget(existing))throw Error('Object outside onboarding scope.');
        if(find(current,existing.id))throw Error('This object is already on the canvas.');
      }else if(!Object.hasOwn(blockTypes,kind))throw Error('Unsupported block type.');
      const prefix='draft:'+(namespace?namespace+':':'');
      const allocate=()=>prefix+(namespace?++componentSerial:++serial);
      let id=existing?existing.id:allocate();
      while(!existing&&find(current,id))id=allocate();
      mutate(d=>d.nodes.push(existing?{...copy(existing),imported:true,x,y,w:216,h:70}:{id,kind,label:blockTypes[kind],number:'',row:kind==='ivrs'?defaultDigitalReceptionistSettings():['ringGroups','pagingGroups'].includes(kind)?defaultRingGroupSettings(kind):kind==='queues'?defaultCallQueueSettings():kind==='prompts'?defaultPromptSettings():{},imported:false,x,y,w:216,h:70}));
      return id;
    },
    move(id,x,y){if(!Number.isFinite(x)||!Number.isFinite(y))return false;return mutate(d=>{const n=find(d,id);if(n){n.x=x;n.y=y;}})},
    edit(id,label,number){
      const n=find(current,id);
      if(!n||n.imported)throw Error('Imported object settings are read-only in this preview.');
      label=String(label).trim();number=String(number).trim();
      if(!label||label.length>100||number.length>64)throw Error('Enter a name (up to 100 characters) and optional number (up to 64).');
      return mutate(d=>Object.assign(find(d,id),{label,number}));
    },
    connect(from,to,label){
      const error=connectionError(current,from,to,label);
      if(error)throw Error(error);
      return mutate(d=>d.edges.push({from,to,label,kind:'route',imported:false}));
    },
    disconnect(from,to,label,kind){
      if(kind==='membership')throw Error('Member assignment is not edited here.');
      return mutate(d=>{d.edges=d.edges.filter(e=>!(e.from===from&&e.to===to&&e.label===label&&e.kind===kind))});
    },
    remove(id){return mutate(d=>{d.nodes=d.nodes.filter(n=>n.id!==id);d.edges=d.edges.filter(e=>e.from!==id&&e.to!==id)})},
    autoLayout(){return commit(draftLayout(current))},
    undo(){if(!past.length)return false;future.push(copy(current));current=past.pop();return true},
    redo(){if(!future.length)return false;past.push(copy(current));current=future.pop();return true}
  };
}

// Round orthogonal corners without changing the connector endpoints or routing slots.
export function roundedConnector(points,radius=10){
 const clean=[];
 for(const p of points)if(!clean.length||p[0]!==clean.at(-1)[0]||p[1]!==clean.at(-1)[1])clean.push(p);
 if(!clean.length)return '';
 let path='M '+clean[0].join(' ');
 for(let i=1;i<clean.length-1;i++){
  const a=clean[i-1],b=clean[i],c=clean[i+1],u=[a[0]-b[0],a[1]-b[1]],v=[c[0]-b[0],c[1]-b[1]];
  const d=Math.hypot(...u),e=Math.hypot(...v);
  if(u[0]*v[1]===u[1]*v[0]){path+=' L '+b.join(' ');continue}
  const r=Math.min(radius,d/2,e/2);
  const before=b.map((n,j)=>n+u[j]*r/d),after=b.map((n,j)=>n+v[j]*r/e);
  path+=' L '+before.join(' ')+' Q '+b.join(' ')+' '+after.join(' ');
 }
 return clean.length>1?path+' L '+clean.at(-1).join(' '):path;
}
export function shouldDeleteSelectedBlock({key,selected,editorFocused,editing=false,dialogOpen=false}){
 return key==='Delete'&&!!selected&&!!editorFocused&&!editing&&!dialogOpen;
}
export function topLeftView(doc,view,padding=24){
 if(!doc.nodes.length)return {...view};
 const x=Math.min(...doc.nodes.map(n=>n.x)),y=Math.min(...doc.nodes.map(n=>n.y));
 return {...view,x:padding-x*view.zoom,y:padding-y*view.zoom};
}

export function connectorGeometry(a,b,index=0,lane=0){
  const x=a.x+a.w/2,y=a.y+a.h,tx=b.x+b.w/2,ty=b.y;
  if(ty-y>=48){
    const mid=(y+ty)/2;
    if(lane!==0){
      const offset=lane*32,via=(x+tx)/2+offset;
      const low=y+Math.min(24,(ty-y)/4),high=ty-Math.min(24,(ty-y)/4);
      return {path:roundedConnector([[x,y],[x,low],[via,low],[via,high],[tx,high],[tx,ty]]),removeX:via,removeY:mid,labelX:via,labelY:mid-13};
    }
    return {path:roundedConnector([[x,y],[x,mid],[tx,mid],[tx,ty]]),removeX:(x+tx)/2,removeY:mid,labelX:(x+tx)/2,labelY:mid-13};
  }
  const side=Math.max(a.x+a.w,b.x+b.w)+36+(index%4)*16+Math.abs(lane)*32,low=y+24,high=ty-24;
  return {path:roundedConnector([[x,y],[x,low],[side,low],[side,high],[tx,high],[tx,ty]]),removeX:side,removeY:(low+high)/2,labelX:side+14,labelY:(low+high)/2-13};
}
