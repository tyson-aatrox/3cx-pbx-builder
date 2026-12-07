import {isHotdeskingExtension} from "./extension-numbering.js?v=0.28.9";
const escapeXml = (value = "") => String(value)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&apos;");

const node = (name, value, indent = 0) => `${"  ".repeat(indent)}<${name}>${escapeXml(value)}</${name}>`;
const option = (code, answer) => `    <option>\n${node("code", code, 3)}\n${node("answer", answer ?? "", 3)}\n    </option>`;

export const defaults = {
  InstallationType: "new", LicenseKey: "", PublicIP: "auto", ManualPublicIP: "",
  StaticOrDynamicIP: "static", LocalIP: "auto", ManualLocalIP: "", NeedFqdn: "yes",
  Hostname: "", DomainGroup: "Oceania", DnsSuffix: "com.au", FullExternalFqdn: "",
  CertificatePath: "", CertificatePassword: "", CertificateKey: "", CertificateKeyPasswordRequest: "",
  HasLocalDns: "no", InternalFqdn: "", HttpsPort: "443", HttpPort: "80", SipPort: "5060",
  TunnelPort: "5090", NumberOfExtensions: "3", MailServerType: "3CX", MailServerAddress: "",
  MailServerReplyTo: "", MailServerUserName: "", MailServerPassword: "",
  Country: "Australia", Timezone: "65", OperatorVoicemail: "999",
  Language: "UK", Promptset: "English", LicenseContactName: "", LicenseCompanyName: "",
  LicenseEmail: "", LicensePhone: "", ResellerId: ""
};

export const optionOrder = Object.keys(defaults);
export const extensionDigitChoices = ["2", "3", "4", "5"];

export const defaultCustomParameters = Object.freeze([
  Object.freeze({Name:"UPDATE_SCHEDULE_OPTIONS",Value:'<Options><GeneralCheck ScheduleType="Interval" ScheduleEnabled="true" ScheduleInterval="2:00:00" /><Firmware ScheduleType="Interval" ScheduleEnabled="true" ScheduleInterval="2:00:00" /><UpdatesGeneral ScheduleType="Daily" ScheduleEnabled="true" ScheduleDays="Friday" ScheduleTime="14:00" /><UpdatesPbx ScheduleType="Daily" ScheduleEnabled="true" ScheduleDays="Friday" ScheduleTime="14:00" /><UpdatesSecurity ScheduleType="Daily" ScheduleEnabled="true" ScheduleDays="Friday" ScheduleTime="14:00" /></Options>',ParameterType:"String",Create:true}),
  Object.freeze({Name:"SEC_DEFENSE_PROGRAM",Value:"1",ParameterType:"Int32",Create:false}),
  Object.freeze({Name:"DO_NOT_SEND_CONGRATULATIONS_EMAIL",Value:"1",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_FILENAME",Value:"3CXScheduledBackup.zip",ParameterType:"String",Create:true}),
  Object.freeze({Name:"BACKUP_LICENSE",Value:"1",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_FQDN",Value:"1",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_PROMPTS",Value:"0",ParameterType:"Int32",Create:false}),
  Object.freeze({Name:"BACKUP_VOICEMAILS",Value:"0",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_RECORDINGS",Value:"0",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_CALLHISTORY",Value:"1",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_PHONE_FIRMWARES",Value:"0",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_HISTORY_COUNT",Value:"1",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"BACKUP_PASSWORD_ENABLED",Value:"0",ParameterType:"Int32",Create:true}),
  Object.freeze({Name:"PBXERRORCODES",Value:"2013",ParameterType:"String",Create:true}),
  Object.freeze({Name:"BUSYPROMPT",Value:"1",ParameterType:"String",Create:true})
]);

const extensionBounds = digits => ({minimum:10**(digits-1),maximum:10**digits-1});

export const aatroxTrunkDefaults = Object.freeze({
  TemplateFilename: "aatroxcommunications.pv.xml",
  Host: "nsip.aatroxcommunications.com.au",
  Port: 0,
  ProxyHost: "",
  ProxyPort: 0,
  SimultaneousCalls: 10,
  RequireRegistrationFor: "InOutCalls",
  TimeBetweenReg: 60,
  DeliverAudio: true,
  DisableVideoCalls: true,
  SupportReinvite: false,
  SupportReplaces: false,
  EnableSRTP: false,
  Codecs: ["G722", "PCMA", "G729", "PCMU"]
});

function xmlList(name, values, itemName, depth) {
  if (!values?.length) return "";
  const pad = "  ".repeat(depth);
  return `${pad}<${name}>\n${values.map(v => node(itemName, v, depth + 1)).join("\n")}\n${pad}</${name}>`;
}

function extensionXml(e) {
  // PlannedRole is project metadata only; setupconfig.xml has no supported role field.
  const fields = ["Number", "FirstName", "LastName", "EmailAddress", "MobileNumber", "OutboundCallerId", "AuthPassword", "AuthID", "AllowLanOnly", "RecordCalls", "TemplateFilename", "MAC", "Language", "ProvisionType"];
  const secured = {...e, AllowLanOnly:true};
  const body = fields.filter(k => secured[k] !== undefined && secured[k] !== "").map(k => node(k, secured[k], 3));
  if (e.Codecs?.length) body.push(xmlList("Codecs", e.Codecs, "codec", 3));
  return `    <extension>\n${body.join("\n")}\n    </extension>`;
}

function inboundXml(rule) {
  const keys = ["Name", "DID", "OfficeHoursDestinationType", "OfficeHoursDestination", "OutOfOfficeHoursDestinationType", "OutOfOfficeHoursDestination"];
  return `      <InboundRule>\n${keys.map(k => node(k, rule[k] ?? "", 4)).join("\n")}\n      </InboundRule>`;
}

function trunkXml(t) {
  const keys = ["Name", "TemplateFilename", "Host", "Port", "ProxyHost", "ProxyPort", "SimultaneousCalls", "RequireRegistrationFor", "AuthID", "AuthPassword", "Use3WayAuth", "SeparateAuthPassword", "ExternalNumber", "OfficeHoursDestinationType", "OfficeHoursDestination", "OutOfOfficeHoursDestinationType", "OutOfOfficeHoursDestination", "DIDNumbers", "OutboundCallerID", "Direction", "DeliverAudio", "DisableVideoCalls", "SupportReinvite", "SupportReplaces", "PublicIpInSipViaHeader", "EnableSRTP", "TimeBetweenReg", "IPInRegistrationContact", "SpecifiedIPForRegistrationContact"];
  const secured = {...t, ...aatroxTrunkDefaults};
  const body = keys.filter(k => secured[k] !== undefined && secured[k] !== "").map(k => node(k, Array.isArray(secured[k]) ? secured[k].join(",") : secured[k], 2));
  if (secured.Codecs?.length) body.push(xmlList("Codecs", secured.Codecs, "codec", 2));
  if (t.InboundRules?.length) body.push(`    <InboundRules>\n${t.InboundRules.map(inboundXml).join("\n")}\n    </InboundRules>`);
  return `  <siptrunk>\n${body.join("\n")}\n  </siptrunk>`;
}

function outboundRuleXml(r) {
  const ranges = r.DNRanges?.length ? `      <DNRanges>\n${r.DNRanges.map(x => `        <DNRange>\n${node("To", x.To, 5)}\n${node("From", x.From, 5)}\n        </DNRange>`).join("\n")}\n      </DNRanges>` : "";
  const groups = xmlList("DNGroups", r.DNGroups, "Group", 3);
  const routes = r.OutboundRoutes?.length ? `      <OutboundRoutes>\n${r.OutboundRoutes.map(x => `        <OutboundRoute>\n${node("Gateway", x.Gateway, 5)}\n${node("StripDigits", x.StripDigits ?? 0, 5)}\n${node("Prepend", x.Prepend ?? "", 5)}\n        </OutboundRoute>`).join("\n")}\n      </OutboundRoutes>` : "";
  return `    <OutboundRule>\n${node("Name", r.Name, 3)}\n${node("Prefix", r.Prefix ?? "", 3)}\n${ranges}\n${node("NumberLengthRanges", Array.isArray(r.NumberLengthRanges) ? r.NumberLengthRanges.join(",") : (r.NumberLengthRanges ?? ""), 3)}\n${groups}\n${routes}\n    </OutboundRule>`;
}

function customParameterXml(parameter) {
  return `    <CustomParameter>\n${node("Name", parameter.Name, 3)}\n${node("Value", parameter.Value, 3)}\n${node("ParameterType", parameter.ParameterType, 3)}\n${node("Create", parameter.Create, 3)}\n    </CustomParameter>`;
}

export function validate(config) {
  const errors = [];
  const d = config.options;
  const required = ["LicenseKey", "NumberOfExtensions", "Country", "Timezone", "LicenseContactName", "LicenseCompanyName", "LicenseEmail"];
  required.forEach(k => { if (!String(d[k] ?? "").trim()) errors.push(`${k} is required.`); });
  const extensionDigits = Number(d.NumberOfExtensions);
  if (!Number.isInteger(extensionDigits) || extensionDigits < 2 || extensionDigits > 5) errors.push("Extension digits must be between 2 and 5.");
  if (d.NeedFqdn === "yes" && (!d.Hostname || !d.DomainGroup || !d.DnsSuffix)) errors.push("3CX FQDN requires hostname, domain group and DNS suffix.");
  if (d.NeedFqdn === "no" && (!d.FullExternalFqdn || !d.CertificatePath)) errors.push("Custom FQDN requires the external FQDN and certificate path/content.");
  if (d.PublicIP === "manual" && !d.ManualPublicIP) errors.push("Manual public IP is required.");
  if (d.LocalIP === "manual" && !d.ManualLocalIP) errors.push("Manual local IP is required.");
  if (d.HasLocalDns === "yes" && !d.InternalFqdn) errors.push("Internal FQDN is required when local DNS is enabled.");
  if (!config.extensions?.length) errors.push("At least one extension is required; the first becomes System Owner.");
  const nums = new Set();
  for (const e of config.extensions || []) {
    if (!e.Number) errors.push("Every extension requires Number.");
    else if (!isHotdeskingExtension(e.Number) && Number.isInteger(extensionDigits)) { const bounds=extensionBounds(extensionDigits); if(!new RegExp(`^\\d{${extensionDigits}}$`).test(String(e.Number))||Number(e.Number)<bounds.minimum||Number(e.Number)>bounds.maximum) errors.push(`Extension ${e.Number} must be exactly ${extensionDigits} digits and between ${bounds.minimum} and ${bounds.maximum}.`); }
    if (nums.has(String(e.Number))) errors.push(`Duplicate extension ${e.Number}.`);
    nums.add(String(e.Number));
    if (e.AuthID && !/^[A-Za-z0-9]{10,}$/.test(e.AuthID)) errors.push(`Extension ${e.Number}: AuthID must be 10+ alphanumeric characters.`);
    if (e.AuthPassword && !/^[A-Za-z0-9]{10,}$/.test(e.AuthPassword)) errors.push(`Extension ${e.Number}: AuthPassword must be 10+ alphanumeric characters.`);
  }
  const trunkNames = new Set((config.trunks || []).map(t => String(t.Name||"").trim()).filter(Boolean));
  for (const t of config.trunks || []) {
    if (!t.Name) errors.push("Every trunk requires Name.");
    const declaredNumbers=[String(t.ExternalNumber||"").trim(),...String(t.DIDNumbers||"").split(",").map(x=>x.trim())].filter(Boolean);
    for (const r of t.InboundRules || []) if (r.DID && !declaredNumbers.includes(r.DID)) errors.push(`${r.Name}: DID is not declared on trunk ${t.Name}.`);
  }
  for (const [ruleIndex,r] of (config.outboundRules || []).entries()) {
    const ruleName=String(r.Name||"").trim()||`Outbound rule ${ruleIndex+1}`;
    for (const [routeIndex,route] of (r.OutboundRoutes || []).entries()) {
      const routeName=routeIndex===0?"primary route":`backup route ${routeIndex}`;
      const gateway=String(route.Gateway||"").trim();
      if(!gateway)errors.push(`${ruleName}: ${routeName} requires a SIP trunk.`);
      else if(!trunkNames.has(gateway))errors.push(`${ruleName}: ${routeName} SIP trunk "${gateway}" does not match a configured trunk name.`);
    }
  }
  return errors;
}

export function generateXml(config) {
  const errors = validate(config);
  if (errors.length) throw new Error(errors.join("\n"));
  const opts = optionOrder.map(k => option(k, config.options[k] ?? "")).join("\n");
  const extensions = `  <extensions>\n${config.extensions.map(extensionXml).join("\n")}\n  </extensions>`;
  const trunks = (config.trunks || []).map(trunkXml).join("\n");
  const outbound = config.outboundRules?.length ? `  <OutboundRules>\n${config.outboundRules.map(outboundRuleXml).join("\n")}\n  </OutboundRules>` : "";
  const ip = config.ipEntries?.length ? `  <IpBlackList>\n${config.ipEntries.map(x => `    <IpBlackListEntry>\n${node("Address", x.Address, 3)}\n${node("Mask", x.Mask, 3)}\n${node("Allowed", x.Allowed, 3)}\n${node("Description", x.Description ?? "", 3)}\n    </IpBlackListEntry>`).join("\n")}\n  </IpBlackList>` : "";
  const customParameters = `  <CustomParameters>\n${defaultCustomParameters.map(customParameterXml).join("\n")}\n  </CustomParameters>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<SetupConfig xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n  <tcxinit>\n${opts}\n  </tcxinit>\n${extensions}\n${trunks}\n${outbound}\n${ip}\n${customParameters}\n</SetupConfig>\n`;
}
