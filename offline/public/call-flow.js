import {assignedNumbersForTrunk, buildCallFlowCsv, callFlowGroups, callFlowNodeTypes, createCallFlowDocument, flowId, makeFlow, makeFlowNode, outputsFor, parseCallFlowDocument} from "./call-flow-model.js?v=0.28.9";
import {calculateCenteredScroll, calculateFitZoom, calculatePanScroll, callFlowCanvasHeight, callFlowCanvasWidth, callFlowNodeHeight, callFlowNodeWidth, callFlowOutputPortPosition, clampCallFlowZoom, viewportToCanvasPoint} from "./call-flow-viewport.js?v=0.28.3";

const esc = value => String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const splitSelectedUsers = value => String(value||"").split(",").map(item=>item.trim()).filter(Boolean);
const icon = type => ({"incoming-call":"↘","ivr":"⑂","time-based":"◷","ring-group":"◉","queue":"≋","forwarding":"→","announcement":"♪","extension":"●","voicemail":"▣","external-number":"↗","hangup":"×"}[type]||"•");
const nodeWidth = node => node?.type==="time-based" ? 328 : callFlowNodeWidth(outputsFor(node).length);
const nodeHeight = node => node?.type==="time-based" ? 108 : callFlowNodeHeight(outputsFor(node).length);

function sampleFlow(trunks,extensions,digits) {
  const flow=makeFlow("Main number routing");
  const add=(type,x,y,data={})=>{const node=makeFlowNode(type,x,y);node.data={...node.data,...data};flow.nodes.push(node);return node};
  const start=flow.nodes[0];start.x=450;start.y=35;start.data={trunk:trunks[0]?.Name||"",did:assignedNumbersForTrunk(trunks[0])[0]||"",department:""};
  const hours=add("time-based",450,180,{officeHours:"Mon-Fri 9:00-17:00"});
  const systemExtension="8".padEnd(Number(digits)||3,"0");
  const mailbox=String(extensions?.[0]?.Number||"");
  const ivr=add("ivr",245,350,{name:"Main Receptionist",extension:systemExtension,greeting:"Thanks for calling. Please select an option."});
  const voicemail=add("voicemail",650,350,{mailbox,greeting:"After-hours greeting"});
  flow.edges=[
    {id:flowId("edge"),from:start.id,fromOutput:"next",to:hours.id},
    {id:flowId("edge"),from:hours.id,fromOutput:"office",to:ivr.id},
    {id:flowId("edge"),from:hours.id,fromOutput:"after",to:voicemail.id}
  ];
  return flow;
}

export function initCallFlowBuilder(container,{getState,onChange,onStatus,customerMode=false}) {
  let currentFlowId=null;
  let selectedNodeId=null;
  let pendingConnection=null;
  let zoom=1;
  let expanded=false;
  let suppressOutputClick=false;
  let panState=null;

  const state=()=>getState();
  const flows=()=>state().callFlows||(state().callFlows=[]);
  const current=()=>{
    const list=flows();
    if (!list.length) return null;
    let flow=list.find(x=>x.id===currentFlowId);
    if (!flow) {flow=list[0];currentFlowId=flow.id;}
    return flow;
  };
  const changed=()=>onChange?.(flows());
  const say=(message,type="")=>onStatus?.(message,type);
  const applyDefaultTrunk=flow=>{if(state().trunks?.length===1)flow.nodes.find(node=>node.type==="incoming-call").data.trunk=state().trunks[0].Name;return flow};
  if(!flows().length){const initial=applyDefaultTrunk(makeFlow("Call flow 1"));flows().push(initial);currentFlowId=initial.id;changed();}
  const addFlow=()=>{const flow=applyDefaultTrunk(makeFlow(`Call flow ${flows().length+1}`));flows().push(flow);currentFlowId=flow.id;selectedNodeId=null;changed();render();};
  const removeFlow=()=>{const flow=current();if(!flow)return;if(!confirm(`Delete ${flow.name}?`))return;const i=flows().findIndex(x=>x.id===flow.id);flows().splice(i,1);currentFlowId=flows()[Math.max(0,i-1)]?.id||null;selectedNodeId=null;changed();render();};
  const addNode=(type,x,y)=>{let flow=current();if(!flow){addFlow();flow=current();}if(type==="incoming-call"){selectedNodeId=flow.nodes.find(node=>node.type==="incoming-call")?.id||null;say("Every call flow already contains its required Incoming call block.");render();return;}const node=makeFlowNode(type,x,y);flow.nodes.push(node);selectedNodeId=node.id;changed();render();};
  const removeSelectedNode=()=>{const flow=current();if(!flow||!selectedNodeId)return false;const selected=flow.nodes.find(node=>node.id===selectedNodeId);if(selected?.type==="incoming-call"){say("The Incoming call block is required and cannot be deleted.","error");return false;}flow.nodes=flow.nodes.filter(x=>x.id!==selectedNodeId);flow.edges=flow.edges.filter(x=>x.from!==selectedNodeId&&x.to!==selectedNodeId);selectedNodeId=null;pendingConnection=null;changed();render();return true;};

  const canvasPoint=(clientX,clientY)=>viewportToCanvasPoint(clientX,clientY,container.querySelector(".cf-stage").getBoundingClientRect(),zoom);
  const connectTo=toId=>{
    if(!pendingConnection||pendingConnection.from===toId)return false;
    const flow=current();
    flow.edges=flow.edges.filter(edge=>!(edge.from===pendingConnection.from&&edge.fromOutput===pendingConnection.output)&&edge.to!==toId);
    flow.edges.push({id:flowId("edge"),from:pendingConnection.from,fromOutput:pendingConnection.output,to:toId});
    pendingConnection=null;changed();renderCanvas();return true;
  };
  const contentBounds=flow=>{
    if(!flow?.nodes.length)return null;
    return {minX:Math.min(...flow.nodes.map(node=>node.x)),minY:Math.min(...flow.nodes.map(node=>node.y)),maxX:Math.max(...flow.nodes.map(node=>node.x+nodeWidth(node))),maxY:Math.max(...flow.nodes.map(node=>node.y+nodeHeight(node)))};
  };
  const applyZoom=(value,preserveCenter=true)=>{
    const scroll=container.querySelector(".cf-scroll"),stage=container.querySelector(".cf-stage"),canvas=container.querySelector(".cf-canvas");
    if(!scroll||!stage||!canvas)return;
    const logicalX=(scroll.scrollLeft+scroll.clientWidth/2)/zoom,logicalY=(scroll.scrollTop+scroll.clientHeight/2)/zoom;
    zoom=clampCallFlowZoom(value);
    stage.style.width=`${callFlowCanvasWidth*zoom}px`;stage.style.height=`${callFlowCanvasHeight*zoom}px`;
    canvas.style.transform=`scale(${zoom})`;
    const label=container.querySelector("[data-zoom-label]");if(label)label.textContent=`${Math.round(zoom*100)}%`;
    if(preserveCenter)requestAnimationFrame(()=>{scroll.scrollLeft=logicalX*zoom-scroll.clientWidth/2;scroll.scrollTop=logicalY*zoom-scroll.clientHeight/2});
  };
  const fitFlow=()=>{
    const scroll=container.querySelector(".cf-scroll"),bounds=contentBounds(current());if(!scroll||!bounds){applyZoom(1,false);return;}
    const next=calculateFitZoom(bounds,scroll.clientWidth,scroll.clientHeight,56);applyZoom(next,false);
    requestAnimationFrame(()=>{
      const position=calculateCenteredScroll(bounds,zoom,scroll.clientWidth,scroll.clientHeight);
      scroll.scrollLeft=position.left;
      scroll.scrollTop=position.top;
    });
  };
  const toggleExpanded=()=>{expanded=!expanded;container.classList.toggle("expanded",expanded);document.body.classList.toggle("call-flow-expanded",expanded);const button=container.querySelector('[data-cf-action="expand"]');if(button)button.textContent=expanded?"Exit workspace":"Expand workspace";requestAnimationFrame(fitFlow)};

  function paletteHtml(){return `<div class="pbx-heading-line"><strong>Routing blocks</strong><details class="pbx-info"><summary aria-label="Call flow help">i</summary><div class="pbx-info-content">Drag a block onto the canvas, or click to add it. Drag from an output dot to the next block’s input. Grab any empty canvas area to pan horizontally or vertically.</div></details></div>${callFlowGroups.map(group=>`<div class="cf-palette-group"><strong>${group}</strong>${Object.entries(callFlowNodeTypes).filter(([,def])=>def.group===group).map(([type,def])=>`<button draggable="${def.start?"false":"true"}" data-node-type="${type}" style="--node-color:${def.color}" ${def.start?"disabled title='Included automatically in every flow'":""}><span>${icon(type)}</span>${def.label}</button>`).join("")}</div>`).join("")}`}

  function summary(node){
    const d=node.data||{};
    if(node.type==="incoming-call"){const count=splitSelectedUsers(d.did).length,route=d.department?` · ${d.department}`:"";return (count?`${count} DID${count===1?"":"s"} selected`:"No DIDs selected")+route;}
    if(node.type==="ivr")return `${d.name||"Unnamed"} · ${(d.options||[]).length} option(s) · ${d.extension?`Ext. ${d.extension}`:"No system extension"}`;
    if(node.type==="time-based")return d.officeHours||"No hours set";
    if(node.type==="ring-group")return `${d.name||"Unnamed"} · ${splitSelectedUsers(d.members).length} member(s)`;
    if(node.type==="queue")return `${d.name||"Unnamed"} · ${splitSelectedUsers(d.agents).length} agent(s)`;
    if(node.type==="extension")return d.ext?`Ext. ${d.ext}`:"No extension set";
    if(node.type==="voicemail")return d.mailbox?`Mailbox ${d.mailbox}`:"No mailbox set";
    return d.destination||d.number||d.message||"";
  }

  function portPosition(flow,node,outputId){
    const outs=outputsFor(node),index=Math.max(0,outs.findIndex(x=>x.id===outputId));
    return callFlowOutputPortPosition(node.x,node.y,index,outs.length,nodeWidth(node),nodeHeight(node));
  }
  const inputPosition=node=>({x:node.x+nodeWidth(node)/2,y:node.y});
  const curve=(a,b)=>{const dy=Math.max(40,Math.abs(b.y-a.y)/2);return `M ${a.x} ${a.y} C ${a.x} ${a.y+dy}, ${b.x} ${b.y-dy}, ${b.x} ${b.y}`};

  function canvasHtml(flow){
    if(!flow)return `<div class="cf-empty">Add a call flow to begin.</div>`;
    const edges=flow.edges.map(edge=>{const from=flow.nodes.find(x=>x.id===edge.from),to=flow.nodes.find(x=>x.id===edge.to);if(!from||!to)return"";const a=portPosition(flow,from,edge.fromOutput),b=inputPosition(to);const label=outputsFor(from).find(x=>x.id===edge.fromOutput)?.label||"";return `<g class="cf-edge" data-edge-id="${edge.id}"><path class="cf-edge-hit" d="${curve(a,b)}"/><path class="cf-edge-line" d="${curve(a,b)}" marker-end="url(#cf-arrow)"/><text x="${(a.x+b.x)/2}" y="${(a.y+b.y)/2-6}">${esc(label)}</text></g>`}).join("");
    const preview=pendingConnection?.x!==undefined?(()=>{const from=flow.nodes.find(node=>node.id===pendingConnection.from);if(!from)return"";const a=portPosition(flow,from,pendingConnection.output),b={x:pendingConnection.x,y:pendingConnection.y};return `<path class="cf-edge-preview" d="${curve(a,b)}"/>`})():"";
    const nodes=flow.nodes.map(node=>{const def=callFlowNodeTypes[node.type],outs=outputsFor(node),w=nodeWidth(node),h=nodeHeight(node);return `<article class="cf-node cf-node-${node.type} ${selectedNodeId===node.id?"selected":""}" data-node-id="${node.id}" style="left:${node.x}px;top:${node.y}px;width:${w}px;height:${h}px;--node-color:${def.color};--output-count:${Math.max(outs.length,1)}">${def.start?"":`<button class="cf-input" data-input-node="${node.id}" aria-label="Connect here"></button>`}<div class="cf-node-head" data-drag-node="${node.id}"><span class="cf-node-icon">${icon(node.type)}</span><div><strong>${esc(def.label)}</strong><small>${esc(summary(node))}</small></div></div><div class="cf-node-outs">${outs.map((out,index)=>`<div class="cf-node-out ${out.kind==="schedule"?"schedule":"action"}" style="left:${((index+1)*100)/(outs.length+1)}%"><span>${esc(out.label)}</span><button class="cf-output ${pendingConnection?.from===node.id&&pendingConnection?.output===out.id?"active":""}" data-output-node="${node.id}" data-output-id="${esc(out.id)}" aria-label="Drag or click to connect ${esc(out.label)}"></button></div>`).join("")}</div></article>`}).join("");
    return `<svg class="cf-lines" width="${callFlowCanvasWidth}" height="${callFlowCanvasHeight}"><defs><marker id="cf-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z"/></marker></defs>${edges}${preview}</svg>${nodes||`<div class="cf-empty">Drag or click a block from the palette.</div>`}`;
  }

  function inspectorHtml(flow){
    const node=flow?.nodes.find(x=>x.id===selectedNodeId);
    if(!node)return `<div class="cf-inspector-empty">Select a block to edit its settings.</div>`;
    const def=callFlowNodeTypes[node.type];
    const userLabel=user=>{const name=[user.FirstName,user.LastName].filter(Boolean).join(" ");return `${user.Number}${name?` — ${name}`:""}`};
    const fieldHtml=f=>{
      const value=node.data[f.key]??"",digits=Number(state().options.NumberOfExtensions)||3,extensionPlaceholder="8".padEnd(digits,"0"),users=state().extensions||[];
      let input;
      if(f.type==="select")input=`<select data-node-field="${f.key}" ${f.required?"required":""}>${f.options.map(x=>`<option ${x===value?"selected":""}>${esc(x)}</option>`).join("")}</select>`;
      else if(f.type==="trunk"){
        if(customerMode)return "";
        input=`<select data-node-field="${f.key}"><option value="">Select trunk</option>${(state().trunks||[]).map(x=>`<option value="${esc(x.Name)}" ${x.Name===value?"selected":""}>${esc(x.Name)}</option>`).join("")}</select>`;
      }
      else if(f.type==="department"){input=`<select data-node-field="${f.key}"><option value="">Trunk-level routing</option>${(state().departments||[]).map(x=>{const departmentValue=x.Number||x.Name;return `<option value="${esc(departmentValue)}" ${String(departmentValue)===String(value)?"selected":""}>${esc(x.Name||"Department")}${x.Number?` · ${esc(x.Number)}`:""}</option>`}).join("")}</select>`;}
      else if(f.type==="dids"){
        const selectedTrunk=(state().trunks||[]).find(trunk=>trunk.Name===node.data.trunk),numbers=assignedNumbersForTrunk(selectedTrunk),selected=new Set(splitSelectedUsers(value));
        if(!selectedTrunk)return `<fieldset class="cf-fieldset"><legend>${esc(f.label)} *</legend><p class="cf-user-picker-empty">Select an Aatrox trunk first.</p></fieldset>`;
        if(!numbers.length)return `<fieldset class="cf-fieldset"><legend>${esc(f.label)} *</legend><p class="cf-user-picker-empty">No numbers are assigned to this trunk.</p></fieldset>`;
        input=`<div class="cf-user-picker">${numbers.map(number=>`<label><input type="checkbox" data-did-field="${f.key}" value="${esc(number)}" ${selected.has(String(number))?"checked":""}> <span>${esc(number)}</span></label>`).join("")}</div>`;
        return `<fieldset class="cf-fieldset"><legend>${esc(f.label)} *</legend>${input}</fieldset>`;
      }
      else if(f.type==="system-extension")input=`<input data-node-field="${f.key}" data-system-extension type="text" inputmode="numeric" pattern="\\d{${digits}}" minlength="${digits}" maxlength="${digits}" value="${esc(value)}" placeholder="${extensionPlaceholder}">`;
      else if(f.type==="user-extension")input=`<select data-node-field="${f.key}" ${f.required?"required":""}><option value="">Select user</option>${users.map(user=>`<option value="${esc(user.Number)}" ${String(user.Number)===String(value)?"selected":""}>${esc(userLabel(user))}</option>`).join("")}</select>`;
      else if(f.type==="toggle")return `<label class="cf-toggle"><input data-node-field="${f.key}" data-node-toggle type="checkbox" ${value===true||value==="true"?"checked":""}><span>${esc(f.label)}</span></label>`;
      else if(f.type==="users"){
        const selected=new Set(splitSelectedUsers(value));
        input=users.length?`<div class="cf-user-picker">${users.map(user=>`<label><input type="checkbox" data-user-field="${f.key}" value="${esc(user.Number)}" ${selected.has(String(user.Number))?"checked":""}> <span>${esc(userLabel(user))}</span></label>`).join("")}</div>`:`<p class="cf-user-picker-empty">Add users on the Users and Extensions page first.</p>`;
        return `<fieldset class="cf-fieldset"><legend>${esc(f.label)}${f.required?" *":""}</legend>${input}</fieldset>`;
      } else input=`<input data-node-field="${f.key}" type="${f.type==="number"?"number":f.type==="email"?"email":"text"}" value="${esc(value)}" placeholder="${esc(f.placeholder||"")}" ${f.required?"required":""} ${f.type==="number"?`min="${f.min??1}" step="1"`:""}>`;
      return `<label>${esc(f.label)}${f.required?" *":""}${input}</label>`;
    };
    const options=def.dynamicOptions?`<div class="cf-options"><strong>Menu options</strong>${(node.data.options||[]).map((opt,i)=>`<div><input data-option-index="${i}" data-option-field="digit" value="${esc(opt.digit)}" inputmode="numeric" pattern="[0-9]" minlength="1" maxlength="1" aria-label="Menu digit 0 to 9"><input data-option-index="${i}" data-option-field="label" value="${esc(opt.label)}"><button data-cf-action="remove-option" data-index="${i}" class="danger">×</button></div>`).join("")}<button data-cf-action="add-option">Add menu option</button></div>`:"";
    return `<div class="cf-inspector-head"><div><span style="color:${def.color}">${icon(node.type)}</span><strong>${esc(def.label)}</strong></div>${def.start?'<span class="pill">Required</span>':'<button data-cf-action="remove-node" class="danger">Delete</button>'}</div>${def.fields.map(fieldHtml).join("")}${options}`;
  }

  function renderCanvas(){const target=container.querySelector(".cf-canvas");if(target)target.innerHTML=canvasHtml(current());}
  function renderInspector(){const target=container.querySelector(".cf-inspector");if(target)target.innerHTML=inspectorHtml(current());}
  function render(){
    const flow=current();
    container.classList.toggle("expanded",expanded);
    const flowOptions=flows().map((item,index)=>`<option value="${esc(item.id)}" ${item.id===flow?.id?"selected":""}>${esc(item.name||`Call flow ${index+1}`)} (${item.nodes.length} blocks)</option>`).join("");
    const editor=`<div class="cf-toolbar"><div class="cf-flow-picker"><label for="cf-active-flow">Call flow <span class="cf-flow-count">${flows().length}</span></label><select id="cf-active-flow" data-cf-flow-select aria-label="Select call flow">${flowOptions}</select><button data-cf-action="add-flow" aria-label="Add call flow">＋</button></div><div class="cf-toolbar-actions"><button data-cf-action="load-sample">Load sample</button><button data-cf-action="clear" ${flow?"":"disabled"}>Clear</button><button data-cf-action="remove-flow" class="danger" ${flow?"":"disabled"}>Delete flow</button></div></div>${flow?`<div class="cf-name"><label>Flow name <input data-flow-name value="${esc(flow.name)}"></label><div class="cf-view-controls"><button data-cf-action="zoom-out" aria-label="Zoom out">−</button><button data-cf-action="fit">Fit flow</button><button data-cf-action="zoom-reset" data-zoom-label aria-label="Reset to 100%">${Math.round(zoom*100)}%</button><button data-cf-action="zoom-in" aria-label="Zoom in">+</button><button data-cf-action="expand">${expanded?"Exit workspace":"Expand workspace"}</button><span>${flow.nodes.length} blocks</span></div></div>`:""}<div class="cf-workspace"><aside class="cf-palette">${paletteHtml()}</aside><div class="cf-scroll"><div class="cf-stage" style="width:${callFlowCanvasWidth*zoom}px;height:${callFlowCanvasHeight*zoom}px"><div class="cf-canvas" style="transform:scale(${zoom})">${canvasHtml(flow)}</div></div></div><aside class="cf-inspector">${inspectorHtml(flow)}</aside></div>`;
    container.innerHTML=`<div class="cf-flow-layout"><div class="cf-flow-editor">${editor}</div></div>`;
  }

  container.addEventListener("click",event=>{
    const output=event.target.closest("[data-output-node]");
    if(output){if(suppressOutputClick){suppressOutputClick=false;return}pendingConnection={from:output.dataset.outputNode,output:output.dataset.outputId};renderCanvas();say("Connector started. Select the input dot on the destination block.");return;}
    const input=event.target.closest("[data-input-node]");
    if(input&&pendingConnection){connectTo(input.dataset.inputNode);return;}
    const edge=event.target.closest("[data-edge-id]");
    if(edge){const flow=current();flow.edges=flow.edges.filter(x=>x.id!==edge.dataset.edgeId);changed();renderCanvas();return;}
    const nodeEl=event.target.closest("[data-node-id]");
    if(nodeEl&&!event.target.closest("button")){selectedNodeId=nodeEl.dataset.nodeId;renderCanvas();renderInspector();return;}
    const nodeType=event.target.closest("[data-node-type]")?.dataset.nodeType;
    if(nodeType){const count=current()?.nodes.length||0;addNode(nodeType,50+(count%4)*260,40+Math.floor(count/4)*150);return;}
    const action=event.target.closest("[data-cf-action]")?.dataset.cfAction;
    if(!action)return;
    if(action==="add-flow")addFlow();
    if(action==="remove-flow")removeFlow();
    if(action==="load-sample"){const next=sampleFlow(state().trunks||[],state().extensions||[],state().options.NumberOfExtensions);const i=flows().findIndex(x=>x.id===current()?.id);if(i>=0)flows()[i]=next;else flows().push(next);currentFlowId=next.id;selectedNodeId=null;changed();render();requestAnimationFrame(fitFlow);}
    if(action==="clear"){const flow=current();if(flow&&confirm(`Clear ${flow.name} and keep its required Incoming call block?`)){const incoming=makeFlowNode("incoming-call",450,40);if(state().trunks?.length===1)incoming.data.trunk=state().trunks[0].Name;flow.nodes=[incoming];flow.edges=[];selectedNodeId=flow.nodes[0].id;changed();render();}}
    if(action==="remove-node")removeSelectedNode();
    if(action==="add-option"){const node=current().nodes.find(x=>x.id===selectedNodeId);node.data.options.push({id:flowId("opt"),digit:"",label:"New option"});changed();render();}
    if(action==="remove-option"){const node=current().nodes.find(x=>x.id===selectedNodeId),index=Number(event.target.closest("[data-index]").dataset.index),removed=node.data.options[index];node.data.options.splice(index,1);current().edges=current().edges.filter(x=>x.fromOutput!==`opt-${removed.id}`);changed();render();}
    if(action==="zoom-out")applyZoom(zoom-0.1);
    if(action==="zoom-in")applyZoom(zoom+0.1);
    if(action==="zoom-reset")applyZoom(1);
    if(action==="fit")fitFlow();
    if(action==="expand")toggleExpanded();
  });

  container.addEventListener("input",event=>{
    const flow=current();if(!flow)return;
    if(event.target.matches("[data-flow-name]")){flow.name=event.target.value;changed();const selectedOption=container.querySelector("[data-cf-flow-select] option:checked");if(selectedOption)selectedOption.textContent=`${flow.name||"Untitled flow"} (${flow.nodes.length} blocks)`;return;}
    const node=flow.nodes.find(x=>x.id===selectedNodeId);if(!node)return;
    if(event.target.dataset.nodeField){const key=event.target.dataset.nodeField;let value=event.target.hasAttribute("data-node-toggle")?event.target.checked:event.target.value;if(event.target.hasAttribute("data-system-extension"))value=value.replace(/\D/g,"").slice(0,Number(state().options.NumberOfExtensions)||3);node.data[key]=value;if(key==="trunk"){const allowed=new Set(assignedNumbersForTrunk((state().trunks||[]).find(trunk=>trunk.Name===value)));node.data.did=splitSelectedUsers(node.data.did).filter(did=>allowed.has(did)).join(", ");}if(!event.target.hasAttribute("data-node-toggle")&&event.target.value!==value)event.target.value=value;changed();renderCanvas();if(key==="trunk")renderInspector();}
    if(event.target.dataset.optionField){let value=event.target.value;if(event.target.dataset.optionField==="digit")value=value.replace(/\D/g,"").slice(0,1);node.data.options[Number(event.target.dataset.optionIndex)][event.target.dataset.optionField]=value;if(event.target.value!==value)event.target.value=value;changed();renderCanvas();}
  });
  container.addEventListener("change",event=>{
    if(event.target.matches("[data-cf-flow-select]")){currentFlowId=event.target.value;selectedNodeId=null;pendingConnection=null;render();requestAnimationFrame(fitFlow);return;}
    if(!event.target.matches("[data-user-field],[data-did-field]"))return;
    const node=current()?.nodes.find(x=>x.id===selectedNodeId);if(!node)return;
    const key=event.target.dataset.userField||event.target.dataset.didField,currentValues=splitSelectedUsers(node.data[key]),value=String(event.target.value);
    const selected=new Set(currentValues);
    if(event.target.checked)selected.add(value);else selected.delete(value);
    node.data[key]=[...selected].join(", ");changed();renderCanvas();
  });

  container.addEventListener("dragstart",event=>{const button=event.target.closest("[data-node-type]");if(button)event.dataTransfer.setData("nodeType",button.dataset.nodeType);});
  container.addEventListener("dragover",event=>{if(event.target.closest(".cf-canvas"))event.preventDefault();});
  container.addEventListener("drop",event=>{const canvas=event.target.closest(".cf-canvas"),type=event.dataTransfer.getData("nodeType");if(!canvas||!type)return;event.preventDefault();const point=canvasPoint(event.clientX,event.clientY);addNode(type,point.x-nodeWidth({type,data:{options:[]}})/2,point.y-30);});
  container.addEventListener("pointerdown",event=>{
    const output=event.target.closest("[data-output-node]");
    if(output){
      event.preventDefault();event.stopPropagation();
      const point=canvasPoint(event.clientX,event.clientY);
      pendingConnection={from:output.dataset.outputNode,output:output.dataset.outputId,x:point.x,y:point.y};renderCanvas();
      const move=pointerEvent=>{const next=canvasPoint(pointerEvent.clientX,pointerEvent.clientY);pendingConnection={...pendingConnection,x:next.x,y:next.y};renderCanvas()};
      const up=pointerEvent=>{window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);const input=document.elementFromPoint(pointerEvent.clientX,pointerEvent.clientY)?.closest?.("[data-input-node]");if(input)connectTo(input.dataset.inputNode);else{delete pendingConnection.x;delete pendingConnection.y;renderCanvas();say("Connector started. Select the input dot on the destination block.")}suppressOutputClick=true;setTimeout(()=>{suppressOutputClick=false},0)};
      window.addEventListener("pointermove",move);window.addEventListener("pointerup",up);return;
    }
    const handle=event.target.closest("[data-drag-node]");
    if(handle&&!event.target.closest("button")){
      const flow=current(),node=flow.nodes.find(x=>x.id===handle.dataset.dragNode),start=canvasPoint(event.clientX,event.clientY);
      const offsetX=start.x-node.x,offsetY=start.y-node.y;
      const move=e=>{const point=canvasPoint(e.clientX,e.clientY);node.x=Math.max(0,point.x-offsetX);node.y=Math.max(0,point.y-offsetY);renderCanvas();};
      const up=()=>{window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);changed();};
      window.addEventListener("pointermove",move);window.addEventListener("pointerup",up);return;
    }
    const canvas=event.target.closest(".cf-canvas"),scroll=container.querySelector(".cf-scroll");
    if(!canvas||!scroll||event.button!==0||event.target.closest("[data-node-id],[data-edge-id],button"))return;
    event.preventDefault();
    panState={startX:event.clientX,startY:event.clientY,left:scroll.scrollLeft,top:scroll.scrollTop};
    scroll.classList.add("panning");
    const move=e=>{const next=calculatePanScroll(panState.left,panState.top,panState.startX,panState.startY,e.clientX,e.clientY);scroll.scrollLeft=next.left;scroll.scrollTop=next.top};
    const up=()=>{window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);scroll.classList.remove("panning");panState=null};
    window.addEventListener("pointermove",move);window.addEventListener("pointerup",up);
  });
  window.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&expanded){toggleExpanded();return;}
    if(event.key!=="Delete"||!selectedNodeId)return;
    const page=container.closest("[data-workflow-page]");
    const active=document.activeElement;
    if(page?.hidden||active?.matches?.("input, textarea, select, button, [contenteditable='true']"))return;
    if(removeSelectedNode()){event.preventDefault();say("Selected block deleted.","ok");}
  });

  const download=(name,data,type)=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();URL.revokeObjectURL(a.href)};
  return {
    render,
    fit:fitFlow,
    collapse(){if(expanded)toggleExpanded()},
    downloadPlan(){download("3cx-call-flow-build-plan.csv",buildCallFlowCsv(flows()),"text/csv")},
    downloadJson(){if(!flows().length)throw new Error("Add at least one call flow before exporting.");download("3cx-customer-call-flows.json",JSON.stringify(createCallFlowDocument(flows()),null,2),"application/json")},
    importJson(text,mode="replace"){
      const imported=parseCallFlowDocument(text);
      if(mode==="append")flows().push(...imported);else flows().splice(0,flows().length,...imported);
      currentFlowId=imported[0].id;selectedNodeId=null;pendingConnection=null;changed();render();
      return imported.length;
    }
  };
}
