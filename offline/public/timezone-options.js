const preferredZones=Object.freeze([
  "Australia/Brisbane",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Hobart",
  "Australia/Adelaide",
  "Australia/Broken_Hill",
  "Australia/Darwin",
  "Australia/Perth",
  "Australia/Eucla",
  "Australia/Lord_Howe",
  "Australia/Lindeman",
  "Pacific/Auckland",
  "Pacific/Chatham"
]);

const fallbackZones=Object.freeze([
  ...preferredZones,
  "UTC",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles"
]);

function availableTimezones(){
  try{
    const zones=Intl.supportedValuesOf("timeZone");
    return Array.isArray(zones)&&zones.length?zones:fallbackZones;
  }catch{
    return fallbackZones;
  }
}

const labelFor=zone=>{
  const location=zone.split("/").at(-1).replaceAll("_"," ");
  if(zone.startsWith("Australia/"))return `Australia — ${location}`;
  if(zone==="Pacific/Auckland"||zone==="Pacific/Chatham")return `New Zealand — ${location}`;
  return zone.replaceAll("_"," ");
};

export function departmentTimezoneChoices(currentValue=""){
  const available=availableTimezones();
  const preferred=preferredZones.filter(zone=>available.includes(zone));
  const remainder=available.filter(zone=>!preferred.includes(zone));
  if(!remainder.includes("UTC"))remainder.unshift("UTC");
  const zones=[...preferred,...remainder];
  const current=String(currentValue||"").trim();
  if(current&&!zones.includes(current))zones.splice(preferred.length,0,current);
  return zones.map(zone=>[zone,labelFor(zone)]);
}

export {preferredZones};
