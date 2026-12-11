export const supportedHandsets={
  Fanvil:["V62","V64","V65","X1SP","X3U Pro","X4U-V2","X5U-V2","X6U-V2","X7","X7C","X210","X7-V2","X7C-V2","X210-V2","X210i-V2"],
  Snom:["D717","D735","D785","D862","D865"],
  Yealink:["T31P","T31G","T33P","T33G","T40G","T41S","T42S","T41U","T42U","T43U","T44U","T44W","T46S","T46U","T48S","T48U","T53","T53C","T53W","T54W","T57W","T58W","T73U","T73W","T74U","T74W","T77U","T85W","T87W","AX83H","AX86R"]
};

export const routerCapableHandsets=new Set([
  "Fanvil|V62","Fanvil|V64","Fanvil|V65","Fanvil|X4U-V2","Fanvil|X5U-V2","Fanvil|X6U-V2","Fanvil|X7-V2","Fanvil|X7C-V2","Fanvil|X210-V2","Fanvil|X210i-V2",
  "Snom|D862","Snom|D865",
  "Yealink|T53","Yealink|T53C","Yealink|T53W","Yealink|T54W","Yealink|T57W","Yealink|T58W","Yealink|T41U","Yealink|T42U","Yealink|T43U","Yealink|T44U","Yealink|T44W","Yealink|T46U","Yealink|T48U","Yealink|T73U","Yealink|T73W","Yealink|T74U","Yealink|T74W","Yealink|T77U","Yealink|T85W","Yealink|T87W","Yealink|AX83H","Yealink|AX86R"
]);
const modelAliases={"X4U V2":"X4U-V2","X5U V2":"X5U-V2","X6U V2":"X6U-V2"};
export function isRouterCapableHandset(handsetOrMake,model){const handset=typeof handsetOrMake==="object"?handsetOrMake:{Make:handsetOrMake,Model:model};return routerCapableHandsets.has(`${handset.Make}|${modelAliases[handset.Model]||handset.Model}`)}

export const handsetDefaults={Type:"Normal",RouterHandsetId:"",DssTransferMethod:"Blind",Timezone:"Australia/Sydney",TimeFormat:"24 hour",BacklightTimeout:"60",ScreenSaverTimeout:"300",CodecPriorities:["G711A","G711U","G722","G729"]};

export function createHandset(id=""){return {Id:id,Extension:"",Make:"Yealink",Model:"T54W",MAC:"",Selected:false,...structuredClone(handsetDefaults)}}

export function handsetLabel(handset,extensions=[]){const user=extensions.find(item=>String(item.Number)===String(handset.Extension)),name=user?[user.FirstName,user.LastName].filter(Boolean).join(" "):"";return `${handset.Extension||"Unassigned"}${name?` - ${name}`:""}`}

export function validateHandsets(handsets=[],extensions=[]){
  const errors=[],extensionNumbers=new Set(extensions.map(item=>String(item.Number))),macs=new Set(),routers=new Set(handsets.filter(item=>item.Type==="Router"&&isRouterCapableHandset(item)).map(item=>item.Id));
  for(const [index,item] of handsets.entries()){const label=`Handset ${index+1}`;if(!extensionNumbers.has(String(item.Extension)))errors.push(`${label}: select an existing user extension.`);if(!supportedHandsets[item.Make]?.includes(item.Model))errors.push(`${label}: select a supported make and model.`);const mac=String(item.MAC||"").replace(/[^a-f0-9]/gi,"").toUpperCase();if(!/^[A-F0-9]{12}$/.test(mac))errors.push(`${label}: enter a valid 12-character MAC address.`);else if(macs.has(mac))errors.push(`${label}: MAC address ${mac} is duplicated.`);else macs.add(mac);if(!["Normal","Router"].includes(item.Type))errors.push(`${label}: phone type must be Normal or Router.`);if(item.Type==="Router"&&!isRouterCapableHandset(item))errors.push(`${label}: ${item.Make} ${item.Model} cannot be configured as a router phone.`);if(item.Type==="Normal"&&item.RouterHandsetId&&(!routers.has(item.RouterHandsetId)||item.RouterHandsetId===item.Id))errors.push(`${label}: select an available router phone.`)}return errors;
}

export function normaliseHandset(item={},idFactory){const make=supportedHandsets[item.Make]?item.Make:"Yealink",requestedModel=modelAliases[item.Model]||item.Model,model=supportedHandsets[make].includes(requestedModel)?requestedModel:supportedHandsets[make][0],id=item.Id||idFactory(),type=item.Type==="Router"&&isRouterCapableHandset(make,model)?"Router":"Normal";return {...createHandset(id),...item,Id:id,Make:make,Model:model,Type:type,RouterHandsetId:type==="Router"?"":item.RouterHandsetId||"",MAC:String(item.MAC||"").replace(/[^a-f0-9]/gi,"").toUpperCase(),CodecPriorities:Array.isArray(item.CodecPriorities)?item.CodecPriorities:String(item.CodecPriorities||"").split(",").map(value=>value.trim()).filter(Boolean)}}

export function buildHandsetCsv(handsets=[],extensions=[]){const quote=value=>`"${String(value??"").replaceAll('"','""')}"`,routers=new Map(handsets.map(item=>[item.Id,item])),rows=[["Extension","User","Make","Model","MAC","Type","Router Phone","DSS Transfer","Timezone","Time Format","Backlight Timeout","Screen Saver Timeout","Codec Priorities"]];for(const item of handsets){const router=routers.get(item.RouterHandsetId);rows.push([item.Extension,handsetLabel(item,extensions),item.Make,item.Model,item.MAC,item.Type,router?handsetLabel(router,extensions):"",item.DssTransferMethod,item.Timezone,item.TimeFormat,item.BacklightTimeout,item.ScreenSaverTimeout,(item.CodecPriorities||[]).join(", ")])}return rows.map(row=>row.map(quote).join(",")).join("\r\n")}
