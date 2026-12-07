#!/usr/bin/env python3
"""Generate a structurally validated 3CX v20 Update 9 backup."""

from __future__ import annotations

import copy
import json
import re
import secrets
import shutil
import string
import struct
import sys
import tempfile
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
import xml.etree.ElementTree as ET


TEMPLATE_BUILD = "20.0.8.1121"
SUPPORTED_SOURCE_BUILD = re.compile(r"^20\.0\.(?:7\.\d+|8\.\d+|9\.995)$")
SYSTEM_DNS = {"*0", "*1", "*777", "*888", "777", "888", "999", "700", "90000", "QCB"}
ALPHANUM = string.ascii_letters + string.digits


def credential(length=16):
    return "".join(secrets.choice(ALPHANUM) for _ in range(length))


def build_parts(version):
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)\.(\d+)", str(version or "").strip())
    if not match:
        raise ValueError(f"Invalid 3CX build version: {version or 'unknown'}")
    return tuple(int(value) for value in match.groups())


def patch_metadata_version(path, version):
    payload = bytearray(Path(path).read_bytes())
    if len(payload) < 68 or not payload.startswith(b"3CX"):
        raise ValueError("Backup metadata is not in the expected 3CX format")
    struct.pack_into("<IIII", payload, 52, *build_parts(version))
    Path(path).write_bytes(payload)


def slug(value):
    result = re.sub(r"[^a-z0-9]", "", str(value or "").lower())
    return result[:32] or credential(12).lower()


def text(node, tag, value):
    child = node.find(tag)
    if child is None:
        child = ET.SubElement(node, tag)
    child.text = "" if value is None else str(value)
    return child


def prop(node, name, value):
    for item in node.findall("./Properties/DNProperty"):
        if item.findtext("Name") == name:
            text(item, "Value", value)
            return
    properties = node.find("Properties")
    if properties is None:
        properties = ET.SubElement(node, "Properties")
    item = ET.SubElement(properties, "DNProperty")
    text(item, "Name", name)
    text(item, "Type", "String")
    text(item, "Value", value)


def remove_children(parent):
    for child in list(parent):
        parent.remove(child)


def clone_reference(ref_tenant, tag, number=None, name=None):
    candidates = ref_tenant.find("DN") if tag not in {"Group", "OutboundRule"} else ref_tenant.find("Groups" if tag == "Group" else "OutboundRules")
    for item in candidates:
        if item.tag != tag:
            continue
        if number is not None and item.findtext("Number") != number:
            continue
        if name is not None and item.findtext("Name") != name:
            continue
        return copy.deepcopy(item)
    raise ValueError(f"Reference object missing: {tag} {number or name or ''}".strip())


def destination(parent, kind, number):
    remove_children(parent)
    normalized = {"Extension": "Extension", "VoiceMail": "VoiceMail", "External": "External", "None": "None", "Queue": "Queue", "IVR": "IVR", "RingGroup": "RingGroup", "Group": "Group"}.get(kind, kind or "None")
    text(parent, "To", normalized)
    if normalized not in {"None", "External"} and number:
        ET.SubElement(parent, "Internal", {"DN": str(number)})
    elif normalized == "External" and number:
        text(parent, "External", number)


def node_destination(node):
    if node is None:
        return ("None", "")
    data = node.get("data", {})
    kinds = {
        "extension": ("Extension", data.get("ext", "")),
        "voicemail": ("VoiceMail", data.get("mailbox", "")),
        "external-number": ("External", data.get("number", "")),
        "forwarding": ("External", data.get("destination", "")),
        "ivr": ("IVR", data.get("extension", "")),
        "queue": ("Queue", data.get("extension", "")),
        "ring-group": ("RingGroup", data.get("extension", "")),
        "hangup": ("None", ""),
    }
    return kinds.get(node.get("type"), ("None", ""))


def connected(flow, node_id, output):
    edge = next((e for e in flow.get("edges", []) if e.get("from") == node_id and e.get("fromOutput") == output), None)
    if not edge:
        return None
    return next((n for n in flow.get("nodes", []) if n.get("id") == edge.get("to")), None)


def compact_route(kind, number, flow_objects):
    kind = str(kind or "None")
    number = str(number or "")
    if kind == "Extension" and number in flow_objects:
        kind = flow_objects[number].tag
    if kind in {"None", "Hangup"}:
        return "None.."
    if kind == "External":
        return f"External..{number}"
    if not number:
        return "None.."
    return f"{kind}.{number}."

def set_periods(hours_node, department, key):
    remove_children(hours_node)
    day_names = [("sunday", "Sunday"), ("monday", "Monday"), ("tuesday", "Tuesday"), ("wednesday", "Wednesday"), ("thursday", "Thursday"), ("friday", "Friday"), ("saturday", "Saturday")]
    for day_key, day_name in day_names:
        value = department.get("Hours", {}).get(day_key, {})
        if not value.get("Enabled"):
            continue
        start = value.get("OfficeStart" if key == "office" else "BreakStart")
        end = value.get("OfficeEnd" if key == "office" else "BreakEnd")
        if start and end:
            periods = ET.SubElement(hours_node, "PeriodsOfDay", {"DayOfWeek": day_name})
            ET.SubElement(periods, "PeriodOfDay", {"begin": start, "end": end})


def make_extension(template, user, owner=False):
    item = copy.deepcopy(template)
    number = str(user.get("Number", ""))
    old_number = item.findtext("Number") or "101"
    text(item, "Number", number)
    text(item, "FirstName", user.get("FirstName", ""))
    text(item, "LastName", user.get("LastName", ""))
    text(item, "EmailAddress", user.get("EmailAddress", ""))
    text(item, "AuthID", user.get("AuthID") or credential(12))
    text(item, "AuthPassword", user.get("AuthPassword") or credential(16))
    text(item, "RecordCalls", "True" if user.get("RecordCalls") else "False")
    prop(item, "ALLOW_LAN_ONLY", "1" if user.get("AllowLanOnly", True) else "0")
    prop(item, "MOBILENUMBER", user.get("MobileNumber", ""))
    prop(item, "OUTBOUND_CALLER_ID", user.get("OutboundCallerId", ""))
    prop(item, "EXTGUID", str(uuid.uuid4()))
    prop(item, "LASTUPDATED", str(uuid.uuid4()))
    prop(item, "DESKPHONE_PASSWORD", credential(10))
    prop(item, "PROVFILE", f"3cxProv_{credential(10).upper()}{number}.xml")
    prop(item, "QUICKMEETING_KEY", credential(24))
    prop(item, "QUICKMEETING_OPENLINK", secrets.token_hex(20))
    friendly = slug(f"{user.get('FirstName','')}{user.get('LastName','')}")
    prop(item, "C2CID", friendly)
    prop(item, "WM_FRIENDLYNAME", friendly)
    for internal in item.findall(".//Internal"):
        if internal.get("DN") == old_number:
            internal.set("DN", number)
    return item


def main(config_path, output_path, template_path, reference_path):
    raise RuntimeError("SAFETY LOCK: Legacy template-based backup generation is disabled because it cannot preserve source credentials, handset assignments and archive contents. Do not use it for live PBX restores.")
    config = json.loads(Path(config_path).read_text(encoding="utf-8"))
    source_build = str(config.get("sourceBackupVersion") or "").strip()
    output_build = source_build or TEMPLATE_BUILD
    if source_build and not SUPPORTED_SOURCE_BUILD.fullmatch(source_build):
        raise ValueError(f"Unsupported source backup version: {source_build}")
    with tempfile.TemporaryDirectory(prefix="threecx-backup-") as tmp:
        work = Path(tmp)
        with zipfile.ZipFile(template_path) as source:
            source.extractall(work)
        db_path = next(work.glob("*Db.xml"))
        root = ET.parse(db_path).getroot()
        ref_root = ET.parse(reference_path).getroot()
        if root.findtext("./header/version") != TEMPLATE_BUILD or ref_root.findtext("./header/version") != TEMPLATE_BUILD:
            raise ValueError(f"Backup templates must both be 3CX {TEMPLATE_BUILD}")
        text(root.find("header"), "version", output_build)
        tenant = root.find("./Tenants/Tenant")
        ref_tenant = ref_root.find("./Tenants/Tenant")
        options = config.get("options", {})
        original_values = {
            root.findtext("./license/company") or "": options.get("LicenseCompanyName", ""),
            root.findtext("./license/contact") or "": f"{config.get('ownerIdentity',{}).get('FirstName','')} {config.get('ownerIdentity',{}).get('LastName','')}".strip(),
            root.findtext("./license/email") or "": options.get("LicenseEmail", ""),
            root.findtext("./license/phone") or "": options.get("LicensePhone", ""),
            root.findtext("./fqdn/externalFqdn") or "": options.get("Hostname", ""),
            root.findtext("./fqdn/internalFqdn") or "": options.get("FullExternalFqdn", "") or ".".join(x for x in (options.get("Hostname", ""), options.get("DnsSuffix", "")) if x),
        }

        text(root.find("header"), "Date", datetime.now(timezone.utc).strftime("%m/%d/%Y %H:%M:%S"))
        license_node = root.find("license")
        owner = config.get("ownerIdentity", {})
        text(license_node, "licensekey", options.get("LicenseKey", ""))
        text(license_node, "company", options.get("LicenseCompanyName", ""))
        text(license_node, "contact", f"{owner.get('FirstName','')} {owner.get('LastName','')}".strip())
        text(license_node, "email", options.get("LicenseEmail", ""))
        text(license_node, "adminemail", options.get("LicenseEmail", ""))
        text(license_node, "phone", options.get("LicensePhone", ""))
        text(license_node, "reseller", options.get("ResellerId", ""))
        fqdn = root.find("fqdn")
        hostname = options.get("Hostname", "")
        full_fqdn = options.get("FullExternalFqdn", "") or ".".join(x for x in (hostname, options.get("DnsSuffix", "")) if x)
        text(fqdn, "externalFqdn", hostname)
        text(fqdn, "internalFqdn", full_fqdn)
        text(fqdn, "domainCode", str(options.get("DnsSuffix", "")).split(".")[-1])
        text(tenant, "Name", options.get("LicenseCompanyName", ""))

        dns = tenant.find("DN")
        for item in list(dns):
            number=item.findtext("Number")
            if item.tag in {"Extension","Queue","RingGroup"} or (item.tag=="ExternalLine" and number!="90000") or (item.tag=="IVR" and number not in {"777","QCB"}):
                dns.remove(item)

        ref_extensions = [x for x in ref_tenant.find("DN") if x.tag == "Extension"]
        normal_template = next((x for x in ref_extensions if x.findtext("Number") == "101"), None)
        owner_template = next((x for x in ref_extensions if x.findtext("Number") == "100"), None)
        if normal_template is None or owner_template is None:
            raise ValueError("Reference backup does not include owner and ordinary-user templates")
        generated_dns = []
        for index, user in enumerate(config.get("extensions", [])):
            generated_dns.append(make_extension(owner_template if index == 0 else normal_template, user, index == 0))

        flow_objects = {}
        flow_department_by_dn = {}
        for flow in config.get("callFlows", []):
            incoming_node = next((n for n in flow.get("nodes", []) if n.get("type") == "incoming-call"), None)
            flow_department = str((incoming_node or {}).get("data", {}).get("department", "") or "")
            for node in flow.get("nodes", []):
                kind = node.get("type")
                data = node.get("data", {})
                number = str(data.get("extension", ""))
                if kind not in {"queue", "ring-group", "ivr"} or not number or number in flow_objects:
                    continue
                if kind == "queue":
                    item = clone_reference(ref_tenant, "Queue", "845")
                    text(item, "Number", number); text(item, "Name", data.get("name", "Queue"))
                    text(item, "PollingStrategy", {"Ring All":"RingAll","Prioritized Hunt":"HuntBy3s","Hunt Random Start":"HuntRandomStart","Round Robin":"RoundRobin","Longest Waiting":"LongestWaiting","Least Talk Time":"LeastTalkTime","Fewest Answered":"FewestAnswered"}.get(data.get("strategy"), "RingAll"))
                    text(item, "RingTimeout", data.get("ringTime", 20)); text(item, "MasterTimeout", data.get("maxWait", 120))
                    prop(item, "MAXCALLERSINQUEUE", "" if str(data.get("maxCallers", "0")) == "0" else data.get("maxCallers"))
                    prop(item, "ALERT_ID", f"q{number}"); prop(item, "C2CID", slug(data.get("name")))
                    members = item.find("Members"); remove_children(members)
                    for dn in str(data.get("agents", "")).split(","):
                        if dn.strip(): ET.SubElement(members, "Member", {"DN":dn.strip(),"QueueStatus":"LoggedIn","SkillGroup":"1"})
                    destination(item.find("Destination"), *node_destination(connected(flow, node.get("id"), "timeout")))
                elif kind == "ring-group":
                    item = clone_reference(ref_tenant, "RingGroup", "801")
                    text(item, "Number", number); text(item, "Name", data.get("name", "Ring Group")); text(item, "RingTime", data.get("timeout", 20))
                    text(item, "RingStrategy", "RingAll" if data.get("strategy") == "Ring All" else "Hunt")
                    prop(item, "C2CID", slug(data.get("name")))
                    members=item.find("Members"); remove_children(members)
                    for dn in str(data.get("members", "")).split(","):
                        if dn.strip(): ET.SubElement(members, "Member", {"DN":dn.strip()})
                    destination(item.find("Destination"), *node_destination(connected(flow,node.get("id"),"no-answer")))
                else:
                    item = clone_reference(ref_tenant, "IVR", "800")
                    text(item, "Number", number); text(item, "Name", data.get("name", "Receptionist")); text(item, "Timeout", data.get("timeout", 8))
                    prop(item, "C2CID", slug(data.get("name")))
                    forwards=item.find("Forwards"); remove_children(forwards)
                    for option in data.get("options", []):
                        target=connected(flow,node.get("id"),f"opt-{option.get('id')}")
                        dtype,dn=node_destination(target)
                        forward=ET.SubElement(forwards,"IVRForward")
                        text(forward,"ForwardType",dtype); text(forward,"Number",option.get("digit", "")); ET.SubElement(forward,"CustomData"); text(forward,"ForwardDN",dn)
                    timeout_target=node_destination(connected(flow,node.get("id"),"timeout"))
                    text(item,"TimeoutForwardType",timeout_target[0]); prop(item,"REDIRECT_UNKNOWN_TO",timeout_target[1])
                flow_objects[number] = item
                if flow_department:
                    flow_department_by_dn[number] = flow_department
                generated_dns.append(item)

        # Departments / Call Handling. GRPxxxx pseudo-DNs are first-class routing
        # targets and own Office Hours, Break, After Hours and Holiday routes.
        groups = tenant.find("Groups")
        default_group = next(x for x in groups if x.findtext("Name") == "__DEFAULT__")
        remove_children(default_group.find("Members"))
        configured_departments = config.get("departments", [])
        extra_groups=[]
        for index, department in enumerate(configured_departments):
            is_default = index == 0 and str(department.get("Name", "")).lower() in {"default", "__default__"}
            group = default_group if is_default else clone_reference(ref_tenant,"Group",name="Test Department")
            remove_children(group.find("Members"))
            if is_default:
                text(group,"Number",department.get("Number") or "GRP0000")
            else:
                text(group,"Name",department.get("Name") or f"Department {index+1}")
                text(group,"Number",department.get("Number") or f"GRP{len(extra_groups)+1:04d}")
                prop(group,"C2CID",f"3cxtalk{secrets.randbelow(900000000)+100000000}")
            prop(group,"LANGUAGE_OVERRIDE",department.get("Language", ""))
            prop(group,"GLOBALLY_VISIBLE","1" if department.get("PublishToAll",True) else "0")
            set_periods(group.find("Hours"),department,"office")
            set_periods(group.find("BreakTime"),department,"break")
            handling = department.get("CallHandling") or {}
            text(group,"OfficeHoursRoute",compact_route(handling.get("OfficeHoursDestinationType"),handling.get("OfficeHoursDestination"),flow_objects))
            text(group,"BreakTimeRoute",compact_route(handling.get("BreakTimeDestinationType"),handling.get("BreakTimeDestination"),flow_objects))
            text(group,"OutOfOfficeHoursRoute",compact_route(handling.get("OutOfOfficeHoursDestinationType"),handling.get("OutOfOfficeHoursDestination"),flow_objects))
            text(group,"HolidaysRoute",compact_route(handling.get("HolidaysDestinationType"),handling.get("HolidaysDestination"),flow_objects))
            if not is_default:
                extra_groups.append(group)
        for group in list(groups):
            if group is not default_group: groups.remove(group)
        groups.extend(extra_groups)

        # All users and generated call-flow DNs are placed in the default group.
        default_members=default_group.find("Members")
        group_by_name={g.findtext("Name"):g for g in extra_groups}
        group_by_number={g.findtext("Number"):g for g in extra_groups}
        group_by_number[default_group.findtext("Number") or "GRP0000"]=default_group
        for index,item in enumerate(generated_dns):
            dn=item.findtext("Number")
            if item.tag == "Extension":
                user=config.get("extensions",[])[index]
                selected=group_by_name.get(str(user.get("Department") or ""))
                selected_members=selected.find("Members") if selected is not None else default_members
                member=ET.SubElement(selected_members,"Member",{"DN":dn,"IsPrimary":"true"})
                role_name="system_owners" if index == 0 else {"Reception":"receptionists","Supervisor":"supervisors","Department Administrator":"group_admins","Manager":"managers","Owner":"group_owners","System Admin":"system_admins","System Owner":"system_owners"}.get(config.get("extensions",[])[index].get("PlannedRole"),"users")
                ET.SubElement(member,"role",{"name":role_name})
            else:
                selected_department = flow_department_by_dn.get(str(dn), "")
                selected = group_by_number.get(selected_department) or group_by_name.get(selected_department)
                selected_members = selected.find("Members") if selected is not None else default_members
                ET.SubElement(selected_members,"Member",{"DN":dn,"IsPrimary":"true"})
            dns.append(item)

        # Aatrox gateways and trunks.
        gateways=root.find("Gateways")
        for gateway in list(gateways):
            if gateway.findtext("Name") != "WebMeeting bridge": gateways.remove(gateway)
        external_counter=10000
        for trunk in config.get("trunks", []):
            gateway=copy.deepcopy(next(x for x in ref_root.find("Gateways") if x.findtext("Name")=="Aatrox"))
            text(gateway,"Name",trunk.get("Name","Aatrox")); gateways.append(gateway)
            line=clone_reference(ref_tenant,"ExternalLine","10000")
            line_number=str(external_counter); external_counter+=1
            text(line,"Number",line_number); text(line,"Gateway",trunk.get("Name","Aatrox")); text(line,"AuthID",trunk.get("AuthID","")); text(line,"AuthPassword",trunk.get("AuthPassword",""))
            text(line,"ExternalNumber",trunk.get("ExternalNumber","")); text(line,"DIDNumbers",trunk.get("DIDNumbers","")); text(line,"Direction",trunk.get("Direction","Both"))
            rules=line.find("RoutingRules"); remove_children(rules)
            for rule in trunk.get("InboundRules", []):
                sample=clone_reference(ref_tenant,"ExternalLine","10000").find("./RoutingRules/ExternalLineRule")
                entry=copy.deepcopy(sample); text(entry,"Data",rule.get("DID",""))
                forwards=entry.find("ForwardDestinations")
                office_number=rule.get("OfficeHoursDestination",""); after_number=rule.get("OutOfOfficeHoursDestination","")
                office_kind=flow_objects.get(str(office_number)).tag if rule.get("OfficeHoursDestinationType")=="Extension" and str(office_number) in flow_objects else rule.get("OfficeHoursDestinationType")
                after_kind=flow_objects.get(str(after_number)).tag if rule.get("OutOfOfficeHoursDestinationType")=="Extension" and str(after_number) in flow_objects else rule.get("OutOfOfficeHoursDestinationType")
                if office_kind=="Group" and not str(office_number).startswith("GRP"): raise ValueError(f"Invalid department group destination: {office_number}")
                if after_kind=="Group" and not str(after_number).startswith("GRP"): raise ValueError(f"Invalid department group destination: {after_number}")
                destination(forwards.find("OfficeHoursDestination"),office_kind,office_number)
                destination(forwards.find("OutOfOfficeHoursDestination"),after_kind,after_number)
                destination(forwards.find("HolidaysDestination"),after_kind,after_number)
                rules.append(entry)
            dns.append(line); generated_dns.append(line)

        outbound=tenant.find("OutboundRules"); remove_children(outbound)
        for priority,rule in enumerate(config.get("outboundRules", [])):
            item=clone_reference(ref_tenant,"OutboundRule")
            text(item,"Name",rule.get("Name") or f"Outbound rule {priority+1}"); text(item,"Priority",priority)
            text(item,"NumberLengthRanges",",".join(map(str,rule.get("NumberLengthRanges",[]))))
            ranges=item.find("DNRanges"); remove_children(ranges)
            for value in rule.get("DNRanges",[]): ET.SubElement(ranges,"DNRange",{"From":str(value.get("From","")),"To":str(value.get("To",""))})
            groups_node=item.find("DNGroups"); remove_children(groups_node)
            for value in rule.get("DNGroups",[]): ET.SubElement(groups_node,"DNGroup",{"Name":str(value)})
            routes=item.find("OutboundRoutes"); remove_children(routes)
            for route in rule.get("OutboundRoutes",[])[:5]:
                route_node=ET.SubElement(routes,"OutboundRoute"); text(route_node,"StripDigits",route.get("StripDigits",0)); text(route_node,"Gateway",route.get("Gateway",""))
                if route.get("Prepend"): text(route_node,"Prepend",route.get("Prepend"))
            text(item,"NumberOfRoutes",len(rule.get("OutboundRoutes",[])[:5])); outbound.append(item)

        # Rebuild mapping table deterministically, preserving all system IDs.
        mapping_path=work/"OtherSettings"/"MappingTable.xml"
        mapping=ET.parse(mapping_path).getroot(); dn_mappings=mapping.find("DNMappings"); group_mappings=mapping.find("GroupMappings")
        existing={x.get("No"):x.get("ID") for x in dn_mappings if x.get("No") not in {"100","GRP0000"}}
        remove_children(dn_mappings); remove_children(group_mappings)
        used_ids={int(v) for v in existing.values()}; next_id=max(used_ids or {0})+1
        for dn,item_id in existing.items(): ET.SubElement(dn_mappings,"DN",{"No":dn,"ID":item_id})
        ET.SubElement(dn_mappings,"DN",{"No":"GRP0000","ID":"28"}); used_ids.add(28)
        ET.SubElement(group_mappings,"Group",{"Name":"__DEFAULT__","ID":"28"})
        all_new=[x.findtext("Number") for x in generated_dns]+[g.findtext("Number") for g in extra_groups]
        for dn in all_new:
            while next_id in used_ids: next_id+=1
            ET.SubElement(dn_mappings,"DN",{"No":dn,"ID":str(next_id)})
            group=next((g for g in extra_groups if g.findtext("Number")==dn),None)
            if group is not None: ET.SubElement(group_mappings,"Group",{"Name":group.findtext("Name"),"ID":str(next_id)})
            used_ids.add(next_id); next_id+=1

        # Structural validation before writing.
        numbers=[x.findtext("Number") for x in tenant.find("DN")]
        if len(numbers)!=len(set(numbers)): raise ValueError("Generated backup contains duplicate DN numbers")
        mapped={x.get("No") for x in dn_mappings}
        missing=set(numbers)|{g.findtext("Number") for g in groups}; missing-=mapped
        if missing: raise ValueError("Missing DN mappings: "+", ".join(sorted(missing)))
        ids=[x.get("ID") for x in dn_mappings]
        if len(ids)!=len(set(ids)): raise ValueError("Generated backup contains duplicate mapping IDs")
        unresolved={x.get("DN") for x in root.findall(".//Internal") if x.get("DN") and x.get("DN") not in mapped}
        if unresolved: raise ValueError("Unresolved internal destinations: "+", ".join(sorted(unresolved)))

        ET.indent(root,space="    "); ET.indent(mapping,space="    ")
        db_bytes=ET.tostring(root,encoding="utf-8",xml_declaration=True)
        db_path.write_bytes(b"\xef\xbb\xbf"+db_bytes)
        ET.ElementTree(mapping).write(mapping_path,encoding="utf-8",xml_declaration=True)

        # Create the per-extension voicemail directory expected by restore.
        voicemail_template=Path(reference_path).with_name("voicemail-greetings.xml")
        for user in config.get("extensions", []):
            number=str(user.get("Number","")); target=work/"vmailprompts"/number
            target.mkdir(parents=True,exist_ok=True)
            if voicemail_template.exists(): shutil.copy2(voicemail_template,target/"greetings.xml")

        # Remove stale customer identity from generated text assets while
        # preserving the exact binary/archive layout of the clean backup.
        for path in work.rglob("*"):
            if not path.is_file() or path == db_path or path == mapping_path or path.suffix.lower() not in {".xml",".cfg",".csv",".txt",".json"} or path.stat().st_size > 5_000_000:
                continue
            try: content=path.read_text(encoding="utf-8-sig")
            except UnicodeDecodeError: continue
            updated=content
            for old,new in original_values.items():
                if old: updated=updated.replace(old,str(new or ""))
            if updated != content: path.write_text(updated,encoding="utf-8")
        metadata_path=work/"metadata"
        patch_metadata_version(metadata_path,output_build)
        with zipfile.ZipFile(output_path,"w") as out:
            out.write(metadata_path,"metadata",compress_type=zipfile.ZIP_STORED)
            for path in sorted(work.rglob("*")):
                if path.is_file() and path != metadata_path:
                    out.write(path,path.relative_to(work).as_posix(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
        with zipfile.ZipFile(output_path) as check:
            bad=check.testzip()
            if bad: raise ValueError(f"Generated ZIP failed CRC validation: {bad}")
            first=check.infolist()[0] if check.infolist() else None
            if first is None or first.filename!="metadata" or first.header_offset!=0 or first.compress_type!=zipfile.ZIP_STORED:
                raise ValueError("Generated ZIP metadata must be the first uncompressed member")
            metadata=check.read("metadata")
            if tuple(struct.unpack_from("<IIII",metadata,52)) != build_parts(output_build):
                raise ValueError("Generated metadata version does not match the requested 3CX build")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit("usage: generate_backup.py CONFIG OUTPUT TEMPLATE REFERENCE")
    main(*sys.argv[1:])
