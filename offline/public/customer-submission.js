import {buildCallFlowCsv,createCallFlowDocument,inboundRuleFromFlow,parseCallFlowDocument,validateCallFlowReferences} from "./call-flow-model.js?v=0.26.0";
import {buildDepartmentCsv,normaliseDepartment,validateDepartments} from "./department-model.js?v=0.26.0";
import {extensionMatchesPlan,extensionPlanFor} from "./extension-numbering.js?v=0.26.0";

export const customerSubmissionFormat="aatrox-3cx-customer-submission";
export const customerSubmissionVersion=1;

const text=value=>String(value??"").trim();
const quote=value=>`"${String(value??"").replaceAll('"','""')}"`;
const clean=value=>Array.isArray(value)?value.map(clean):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).filter(([key])=>key!=="_id"&&!/AuthID|AuthPassword/i.test(key)).map(([key,item])=>[key,clean(item)])):value;

export function validateLicenseOwner(owner={}){
  const errors=[];
  for(const [key,label] of [["firstName","First Name"],["lastName","Last Name"],["companyName","Company Name"],["emailAddress","Email Address"],["phoneNumber","Phone Number"],["country","Country"],["timeZone","Time Zone"]])if(!text(owner[key]))errors.push(`License Owner: ${label} is required.`);
  if(owner.emailAddress&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(owner.emailAddress)))errors.push("License Owner: enter a valid Email Address.");
  if(owner.phoneNumber&&!/^\+[1-9]\d{7,14}$/.test(text(owner.phoneNumber)))errors.push("License Owner: Phone Number must use +E.164 format, for example +61412345678.");
  if(text(owner.country)==="Australia"&&!text(owner.state))errors.push("License Owner: State is required for Australia.");
  return errors;
}

export function validateCustomerSubmissionData(data={}){
  const errors=[...validateLicenseOwner(data.licenseOwner),...validateDepartments(data.departments||[])];
  const digits=Number(data.extensionDigits),plan=extensionPlanFor(digits),extensions=data.extensions||[],seen=new Set();
  if(!plan)errors.push("Select an extension length between 2 and 5 digits.");
  if(!extensions.length)errors.push("Add at least one user and extension.");
  for(const [index,user] of extensions.entries()){
    const number=text(user.Number),label=`User ${index+1}`;
    if(!plan||!extensionMatchesPlan(number,digits))errors.push(`${label}: Extension must match the selected ${digits || "2 to 5"}-digit plan.`);
    if(seen.has(number))errors.push(`${label}: Extension ${number} is duplicated.`);seen.add(number);
    if(!text(user.FirstName))errors.push(`${label}: First Name is required.`);
    if(!text(user.LastName))errors.push(`${label}: Last Name is required.`);
    if(!text(user.EmailAddress)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(user.EmailAddress)))errors.push(`${label}: a valid Email Address is required.`);
  }
  const callFlows=data.callFlows||[];
  const businessNumbers=new Set((data.businessNumbers||[]).map(text).filter(Boolean));
  if(!businessNumbers.size)errors.push("Add at least one inbound business number.");
  for(const number of businessNumbers)if(!/^\+?[1-9]\d{5,14}$/.test(number))errors.push(`Inbound business number ${number} is invalid. Use digits with an optional leading +.`);
  if(!callFlows.length)errors.push("Add at least one inbound call flow.");
  for(const flow of callFlows){const mapped=inboundRuleFromFlow(flow);if(mapped.error)errors.push(mapped.error);for(const did of String(flow.nodes?.find(node=>node.type==="incoming-call")?.data?.did||"").split(",").map(value=>value.trim()).filter(Boolean))if(!businessNumbers.has(did))errors.push(`${flow.name}: DID ${did} is not in the submitted inbound business numbers.`);}
  const references=validateCallFlowReferences(callFlows,extensions,digits);errors.push(...references.errors);
  return {errors:[...new Set(errors)],warnings:references.warnings};
}

export function createCustomerSubmission(data={}){
  const checked=validateCustomerSubmissionData(data);
  if(checked.errors.length)throw new Error(checked.errors.join("\n"));
  return {
    format:customerSubmissionFormat,
    version:customerSubmissionVersion,
    submittedAt:new Date().toISOString(),
    licenseOwner:clean(data.licenseOwner),
    extensionDigits:Number(data.extensionDigits),
    extensions:clean(data.extensions||[]),
    departments:clean((data.departments||[]).map(normaliseDepartment)),
    businessNumbers:[...new Set((data.businessNumbers||[]).map(text).filter(Boolean))],
    callFlows:createCallFlowDocument(data.callFlows||[])
  };
}

export function parseCustomerSubmissionDocument(input){
  let document;
  try{document=typeof input==="string"?JSON.parse(input):input;}catch{throw new Error("The customer submission is not valid JSON.");}
  if(document?.format!==customerSubmissionFormat)throw new Error("This is not an Aatrox customer submission.");
  if(Number(document.version)!==customerSubmissionVersion)throw new Error(`Unsupported customer submission version: ${document.version}.`);
  const parsed={...document,licenseOwner:{...document.licenseOwner},extensionDigits:Number(document.extensionDigits),extensions:clean(document.extensions||[]),departments:(document.departments||[]).map(normaliseDepartment),businessNumbers:(document.businessNumbers||[]).map(text).filter(Boolean),callFlows:parseCallFlowDocument(document.callFlows)};
  const checked=validateCustomerSubmissionData(parsed);
  if(checked.errors.length)throw new Error(checked.errors.join("\n"));
  return {...parsed,warnings:checked.warnings};
}

export async function parseCustomerSubmissionZip(buffer){
  if(!globalThis.JSZip)throw new Error("ZIP support is unavailable.");
  const zip=await globalThis.JSZip.loadAsync(buffer),entry=zip.file("customer-submission.json");
  if(!entry)throw new Error("The ZIP does not contain customer-submission.json.");
  return parseCustomerSubmissionDocument(await entry.async("string"));
}

const licenseOwnerCsv=owner=>[["First Name","Last Name","Company Name","Email Address","Phone Number","Country","State","Time Zone"],[owner.firstName,owner.lastName,owner.companyName,owner.emailAddress,owner.phoneNumber,owner.country,owner.state,owner.timeZone]].map(row=>row.map(quote).join(",")).join("\r\n");
const extensionsCsv=extensions=>[["Extension","First Name","Last Name","Email Address","Mobile","Outbound Caller ID","Permission Role","Record Calls"],...(extensions||[]).map(user=>[user.Number,user.FirstName,user.LastName,user.EmailAddress,user.MobileNumber,user.OutboundCallerId,user.PlannedRole,user.RecordCalls?"Yes":"No"])].map(row=>row.map(quote).join(",")).join("\r\n");

export async function buildCustomerSubmissionZip(data){
  if(!globalThis.JSZip)throw new Error("ZIP support is unavailable.");
  const submission=createCustomerSubmission(data),zip=new globalThis.JSZip();
  zip.file("customer-submission.json",JSON.stringify(submission,null,2));
  zip.file("license-owner.csv",licenseOwnerCsv(submission.licenseOwner));
  zip.file("extensions.csv",extensionsCsv(submission.extensions));
  zip.file("departments.csv",buildDepartmentCsv(submission.departments));
  zip.file("call-flows.json",JSON.stringify(submission.callFlows,null,2));
  zip.file("call-flow-build-plan.csv",buildCallFlowCsv(data.callFlows||[]));
  zip.file("README.txt","Aatrox 3CX customer submission\r\n\r\nImport this ZIP using Import customer submission in the 3CX Deployment Generator. The package contains no PBX credentials, SIP trunk credentials, outbound rules or setupconfig.xml.\r\n");
  return {blob:await zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:6}}),submission};
}
