export const extensionPlans=Object.freeze({
  2:Object.freeze({digits:2,minimum:10,maximum:99,label:"2 digits (10–99)"}),
  3:Object.freeze({digits:3,minimum:100,maximum:999,label:"3 digits (100–999)"}),
  4:Object.freeze({digits:4,minimum:1000,maximum:9999,label:"4 digits (1000–9999)"}),
  5:Object.freeze({digits:5,minimum:10000,maximum:99999,label:"5 digits (10000–99999)"})
});

export function extensionPlanFor(value){return extensionPlans[Number(value)]||null}

export function isHotdeskingExtension(value){
  return /^HD\d{5}$/.test(String(value??"")) && Number(String(value).slice(2)) >= 1;
}

export function extensionMatchesPlan(value,digits){
  const plan=extensionPlanFor(digits),text=String(value??"");
  return Boolean(plan&&new RegExp(`^\\d{${plan.digits}}$`).test(text)&&Number(text)>=plan.minimum&&Number(text)<=plan.maximum);
}

export function renumberExtensions(extensions,digits){
  const plan=extensionPlanFor(digits);
  if(!plan)throw new Error("Extension length must be between 2 and 5 digits.");
  if(extensions.filter(item=>!isHotdeskingExtension(item.Number)).length>plan.maximum-plan.minimum+1)throw new Error(`There are too many users for ${plan.label}.`);
  let index=0;
  extensions.forEach(item=>{if(!isHotdeskingExtension(item.Number))item.Number=String(plan.minimum+index++);});
  return extensions;
}
