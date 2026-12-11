import {departmentDays} from './department-model.js';
export const DAYS=departmentDays;
export function blankHours(){return {timezone:'',days:Object.fromEntries(DAYS.map(([key])=>[key,{status:'unknown',OfficeStart:'',OfficeEnd:'',BreakStart:'',BreakEnd:''}]))}}
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const validTime=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function validateHours(h){
 if(!exact(h,['timezone','days'])||typeof h.timezone!=='string'||h.timezone.length>100||!exact(h.days,DAYS.map(([k])=>k)))return ['Invalid office hours'];
 const errors=[];
 if(h.timezone){try{new Intl.DateTimeFormat('en',{timeZone:h.timezone})}catch{errors.push('Invalid time zone')}}
 for(const [key,label] of DAYS){
  const day=h.days[key];
  if(!exact(day,['status','OfficeStart','OfficeEnd','BreakStart','BreakEnd'])||!['unknown','closed','open'].includes(day.status)){errors.push(label+': invalid schedule');continue}
  const values=[day.OfficeStart,day.OfficeEnd,day.BreakStart,day.BreakEnd];
  if(values.some(v=>v!==''&&!validTime(v))){errors.push(label+': invalid time');continue}
  if(day.status!=='open'){if(values.some(Boolean))errors.push(label+': clear times for closed or unknown day');continue}
  if(!day.OfficeStart||!day.OfficeEnd||day.OfficeStart>=day.OfficeEnd)errors.push(label+': office start must precede end');
  if(Boolean(day.BreakStart)!==Boolean(day.BreakEnd)||day.BreakStart&&(day.BreakStart>=day.BreakEnd||day.BreakStart<day.OfficeStart||day.BreakEnd>day.OfficeEnd))errors.push(label+': break must be within office hours');
 }
 return errors;
}
export const TIME_FIELDS=['OfficeStart','OfficeEnd','BreakStart','BreakEnd'];
export function defaultHours(){
 const h=blankHours();
 for(const [key] of DAYS){h.days[key].status='closed'}
 for(const [key] of DAYS.slice(0,5))h.days[key]={status:'open',OfficeStart:'09:00',OfficeEnd:'17:00',BreakStart:'',BreakEnd:''};
 return h;
}
// Status is derived from the time fields, not selected by the operator.
export function deriveDay(fields){
 const times=Object.fromEntries(TIME_FIELDS.map(k=>[k,fields[k]]));
 return {status:times.OfficeStart||times.OfficeEnd?'open':'closed',...times};
}
export function replicateOfficeHours(h,source,targets){
 const keys=DAYS.map(([key])=>key);
 if(!keys.includes(source)||!Array.isArray(targets)||!targets.length||targets.some(k=>!keys.includes(k)||k===source)||new Set(targets).size!==targets.length)throw Error('Select a source day and at least one other day');
 const result=structuredClone(h),from=deriveDay(h.days[source]);
 const errors=validateHours({timezone:'',days:{...blankHours().days,[source]:from}});
 if(errors.length)throw Error(errors.join('; '));
 for(const key of targets)result.days[key]=deriveDay({...result.days[key],OfficeStart:from.OfficeStart,OfficeEnd:from.OfficeEnd});
 const test=blankHours();
 for(const key of targets)test.days[key]=result.days[key];
 const conflicts=validateHours(test);
 if(conflicts.length)throw Error('Existing break hours conflict with the copied office hours. Adjust or clear them first. '+conflicts.join('; '));
 return result;
}
export function hoursSummary(h){const open=DAYS.filter(([k])=>h.days[k].OfficeStart&&h.days[k].OfficeEnd).length;return open===0?'No office hours set':open+' / 7 days open'}

export function copyOfficeHoursGroup(h,source,group){
 if(!['weekdays','weekends'].includes(group))throw Error('Invalid copy group');
 const days=(group==='weekdays'?DAYS.slice(0,5):DAYS.slice(5)).map(([key])=>key);
 return replicateOfficeHours(h,source,days.filter(key=>key!==source));
}
