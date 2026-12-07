export function splitLicenseContactName(value=""){
  const parts=String(value).trim().split(/\s+/).filter(Boolean);
  return {FirstName:parts.shift()||"",LastName:parts.join(" ")};
}

export function ownerIdentityFromOptions(options={},identity={}){
  const fallback=splitLicenseContactName(options.LicenseContactName);
  const hasExplicitIdentity=String(identity.FirstName||"").trim()||String(identity.LastName||"").trim();
  return {
    FirstName:String(hasExplicitIdentity?identity.FirstName:fallback.FirstName).trim(),
    LastName:String(hasExplicitIdentity?identity.LastName:fallback.LastName).trim()
  };
}

const lastSyncedNames=new WeakMap();

export function syncSystemOwner(state,createOwner){
  const optionName=String(state.options?.LicenseContactName||"").trim();
  const currentIdentity=ownerIdentityFromOptions({},state.ownerIdentity);
  const identityName=[currentIdentity.FirstName,currentIdentity.LastName].filter(Boolean).join(" ");
  const lastSyncedName=lastSyncedNames.get(state);
  const importedIdentity=lastSyncedName!==undefined&&optionName!==lastSyncedName&&optionName!==identityName
    ? splitLicenseContactName(optionName)
    : state.ownerIdentity;
  state.ownerIdentity=ownerIdentityFromOptions(state.options,importedIdentity);
  state.options.LicenseContactName=[state.ownerIdentity.FirstName,state.ownerIdentity.LastName].filter(Boolean).join(" ");
  lastSyncedNames.set(state,state.options.LicenseContactName);
  if(!Array.isArray(state.extensions))state.extensions=[];
  if(!state.extensions.length)state.extensions.push(createOwner());
  const owner=state.extensions[0];
  owner.FirstName=state.ownerIdentity.FirstName;
  owner.LastName=state.ownerIdentity.LastName;
  owner.EmailAddress=String(state.options.LicenseEmail||"").trim();
  owner.PlannedRole="System Owner";
  return owner;
}
