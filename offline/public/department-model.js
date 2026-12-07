export const departmentDays = Object.freeze([
  ["monday","Monday"],["tuesday","Tuesday"],["wednesday","Wednesday"],
  ["thursday","Thursday"],["friday","Friday"],["saturday","Saturday"],["sunday","Sunday"]
]);

const dayHours = enabled => ({Enabled:enabled,OfficeStart:enabled?"09:00":"",OfficeEnd:enabled?"17:00":"",BreakStart:"",BreakEnd:""});

export function defaultDepartment() {
  return {
    Name:"",Number:"",PromptSet:"English",Language:"UK",PublishToAll:false,Timezone:"Australia/Brisbane",
    CallHandling:{OfficeHoursDestinationType:"None",OfficeHoursDestination:"",BreakTimeDestinationType:"None",BreakTimeDestination:"",OutOfOfficeHoursDestinationType:"None",OutOfOfficeHoursDestination:"",HolidaysDestinationType:"None",HolidaysDestination:""},
    Hours:Object.fromEntries(departmentDays.map(([key],index)=>[key,dayHours(index<5)]))
  };
}

export function normaliseDepartment(value={}) {
  const defaults=defaultDepartment();
  return {...defaults,...value,CallHandling:{...defaults.CallHandling,...(value.CallHandling||{})},Hours:Object.fromEntries(departmentDays.map(([key])=>[key,{...defaults.Hours[key],...(value.Hours?.[key]||{})}]))};
}

const timeValue=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value||""))?String(value):"";

export function applyDepartmentRange(value,kind,scope,start,end) {
  if(!["office","break"].includes(kind))throw new Error("Select Office Hours or Break Hours.");
  if(!["weekdays","all"].includes(scope))throw new Error("Select weekdays or all days.");
  const from=timeValue(start),to=timeValue(end);
  if(!from||!to)throw new Error("Enter valid start and end hours and minutes.");
  if(from>=to)throw new Error("The start time must be earlier than the end time.");
  const department=normaliseDepartment(value),targets=scope==="weekdays"?departmentDays.slice(0,5):departmentDays;
  for(const [dayKey] of targets){
    const day=department.Hours[dayKey];
    if(kind==="office"){day.Enabled=true;day.OfficeStart=from;day.OfficeEnd=to;}
    else {day.BreakStart=from;day.BreakEnd=to;}
  }
  return department;
}

/** Copy office opening status/time only. Break hours and routing are intentionally untouched. */
export function copyDepartmentOfficeHours(sourceValue,targetValue) {
  const source=normaliseDepartment(sourceValue),target=normaliseDepartment(targetValue);
  for(const [key] of departmentDays){
    const from=source.Hours[key],to=target.Hours[key];
    to.Enabled=Boolean(from.Enabled);
    to.OfficeStart=from.OfficeStart;
    to.OfficeEnd=from.OfficeEnd;
  }
  return target;
}

export function clearDepartmentHours(value,kind) {
  if(!["office","break"].includes(kind))throw new Error("Select Office Hours or Break Hours.");
  const department=normaliseDepartment(value);
  for(const [dayKey] of departmentDays){
    const day=department.Hours[dayKey];
    if(kind==="office"){
      day.Enabled=false;day.OfficeStart="";day.OfficeEnd="";day.BreakStart="";day.BreakEnd="";
    } else {day.BreakStart="";day.BreakEnd="";}
  }
  return department;
}

export function validateDepartments(departments=[]) {
  const errors=[],names=new Set();
  for(const [index,raw] of departments.entries()){
    const department=normaliseDepartment(raw),label=department.Name.trim()||`Department ${index+1}`,key=department.Name.trim().toLowerCase();
    if(!department.Name.trim())errors.push(`Department ${index+1}: Name is required.`);
    else if(names.has(key))errors.push(`Department name ${department.Name.trim()} is duplicated.`);
    names.add(key);
    if(!department.PromptSet.trim())errors.push(`${label}: Prompt Set is required.`);
    if(!department.Language.trim())errors.push(`${label}: Department Language is required.`);
    if(!department.Timezone.trim())errors.push(`${label}: Time Zone is required.`);
    for(const [dayKey,dayLabel] of departmentDays){
      const hours=department.Hours[dayKey];if(!hours.Enabled)continue;
      const rawOfficeStart=String(hours.OfficeStart||"").trim(),rawOfficeEnd=String(hours.OfficeEnd||"").trim(),rawBreakStart=String(hours.BreakStart||"").trim(),rawBreakEnd=String(hours.BreakEnd||"").trim();
      const officeStart=timeValue(rawOfficeStart),officeEnd=timeValue(rawOfficeEnd),breakStart=timeValue(rawBreakStart),breakEnd=timeValue(rawBreakEnd);
      if(!officeStart||!officeEnd)errors.push(`${label}: ${dayLabel} requires Office Start and Office End.`);
      else if(officeStart>=officeEnd)errors.push(`${label}: ${dayLabel} Office Start must be earlier than Office End.`);
      if(Boolean(rawBreakStart)!==Boolean(rawBreakEnd))errors.push(`${label}: ${dayLabel} requires both Break Start and Break End.`);
      if(rawBreakStart&&!breakStart)errors.push(`${label}: ${dayLabel} Break Start must contain valid hours and minutes.`);
      if(rawBreakEnd&&!breakEnd)errors.push(`${label}: ${dayLabel} Break End must contain valid hours and minutes.`);
      if(breakStart&&breakEnd){
        if(breakStart>=breakEnd)errors.push(`${label}: ${dayLabel} Break Start must be earlier than Break End.`);
        if(officeStart&&officeEnd&&(breakStart<officeStart||breakEnd>officeEnd))errors.push(`${label}: ${dayLabel} break must fall within office hours.`);
      }
    }
  }
  return [...new Set(errors)];
}

export function buildDepartmentCsv(departments=[]) {
  const quote=value=>`"${String(value??"").replaceAll('"','""')}"`;
  const rows=[["Department","Prompt Set","Language","Publish to All Extensions","Time Zone","Day","Enabled","Office Start","Office End","Break Start","Break End"]];
  for(const raw of departments){
    const department=normaliseDepartment(raw);
    for(const [dayKey,dayLabel] of departmentDays){
      const hours=department.Hours[dayKey];
      rows.push([department.Name,department.PromptSet,department.Language,department.PublishToAll?"Yes":"No",department.Timezone,dayLabel,hours.Enabled?"Yes":"No",hours.OfficeStart,hours.OfficeEnd,hours.BreakStart,hours.BreakEnd]);
    }
  }
  return rows.map(row=>row.map(quote).join(",")).join("\r\n");
}
