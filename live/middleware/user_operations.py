"""Extension create/bulk-update staged operations; exact changes only, no deletes."""
import copy
import hashlib
import json
import os
import re
import secrets
import time
import urllib.error

from pbx_transport import request_bytes

MAX_BATCH = 25
TTL = 120
ALLOWED_CHANGES = {'FirstName', 'LastName', 'EmailAddress'}
PREVIEW_PHONE_FIELDS = {'MobileNumber', 'OutboundCallerID'}

# The exact pilot allowlist is supplied only through server-side deployment
# configuration. No host is trusted by default; wildcard and IP entries fail closed.
def pilot_allowed_hosts():
    raw = os.getenv('PBX_PILOT_ALLOWED_HOSTS', '')
    hosts = set()
    for value in raw.split(','):
        host = value.strip().lower().rstrip('.')
        if re.fullmatch(r'(?=.{1,253}\Z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', host):
            hosts.add(host)
    return hosts


def pilot_target_host():
    host = os.getenv('PBX_WRITE_ALLOWED_HOST', '').strip().lower().rstrip('.')
    return host if host and host in pilot_allowed_hosts() else None

CREATE_ROLES = {'users','receptionists','managers','group_admins','group_owners','system_admins','system_owners'}


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def _json(session, path, method='GET', body=None):
    if not path.startswith('/xapi/v1/') or '..' in path or '\\' in path:
        raise Problem(400, 'Invalid API path')
    headers = {'Authorization': 'Bearer ' + session['token'], 'Accept': 'application/json', 'Ngsw-Bypass': 'bypass'}
    payload = None
    if body is not None:
        payload = json.dumps(body, ensure_ascii=True, separators=(',', ':')).encode('utf-8')
        headers['Content-Type'] = 'application/json'
    code, raw, _ = request_bytes(session['base'] + path, method=method, headers=headers, data=payload,
                                 max_bytes=4_000_000, timeout=20)
    return code, json.loads(raw) if raw.strip() else {}


def all_users(session, include_groups=False):
    """Read base user data; retrieve each optional projection independently.

    Unsupported optional fields must not erase other supported data. Only
    explicitly selected fields are returned to the application.
    """
    output = []
    optional = {'MobileNumber': ('MobileNumber', 'Mobile'),
                'OutboundCallerID': ('OutboundCallerID', 'OutboundCallerId')}
    def query(path, optional_read=False):
        try:
            _, data = _json(session, path)
        except urllib.error.HTTPError as ex:
            if optional_read and ex.code in (400,403,404,422):
                return None
            raise
        rows = data.get('value') if isinstance(data,dict) else None
        if not isinstance(rows,list) or any(not isinstance(r,dict) for r in rows):
            raise Problem(502,'Unexpected 3CX user response')
        return rows
    for skip in range(0,10000,100):
        path = ('/xapi/v1/Users?$top=100&$skip='+str(skip)+
                ('&$orderby=Number' if include_groups else '')+
                '&$select=Id,Number,FirstName,LastName,EmailAddress')
        rows = None
        if include_groups:
            rows = query(path+',MobileNumber,OutboundCallerID&$expand=Groups($expand=Rights)',True)
            if rows is None:
                rows = query(path+'&$expand=Groups($expand=Rights)',True)
            if rows is None:
                rows = query(path+'&$expand=Groups',True)
        if rows is None:
            rows = query(path)
        cleaned = [_snapshot(u) for u in rows]
        if include_groups:
            for source, dest in zip(rows,cleaned):
                if isinstance(source.get('Groups'),list):
                    dest['Groups'] = [{
                        'GroupId':g.get('GroupId'), 'Name':g.get('Name'),
                        'Rights':{'RoleName':g['Rights'].get('RoleName') if isinstance(g.get('Rights'),dict) else None}
                    } for g in source['Groups'] if isinstance(g,dict)]
                for canonical, names in optional.items():
                    for name in names:
                        if name in source and (source[name] is None or isinstance(source[name],str)):
                            dest[canonical] = source[name]; break
            # Query each missing field separately; match by both ID and Number.
            for canonical, names in optional.items():
                if all(canonical in u for u in cleaned): continue
                for name in names:
                    extra = query('/xapi/v1/Users?$top=100&$skip='+str(skip)+'&$orderby=Number&$select=Id,Number,'+name,True)
                    if extra is None: continue
                    index={(u.get('Id'),u.get('Number')):u for u in extra}
                    for dest in cleaned:
                        source=index.get((dest['Id'],dest['Number']),{})
                        if canonical not in dest and name in source and (source[name] is None or isinstance(source[name],str)):
                            dest[canonical]=source[name]
                    if all(canonical in u for u in cleaned): break
        output.extend(cleaned)
        if len(rows)<100: return output
    raise Problem(409,'Too many users to list safely')


def all_groups(session):
    output = []
    for skip in range(0, 10000, 100):
        _, data = _json(session, '/xapi/v1/Groups?$top=100&$skip='+str(skip)+'&$select=Id,Name,Number')
        rows = data.get('value')
        if not isinstance(rows, list):
            raise Problem(502, 'Unexpected 3CX department response')
        output.extend(rows)
        if len(rows) < 100:
            return output
    raise Problem(409, 'Too many departments to list safely')


def department_configurations(session):
    """Read only explicit department scheduling fields; preserve native values."""
    output = []
    fields = ('Id','Name','Number','IsDefault','TimeZoneId','Hours','BreakTime')
    for skip in range(0,10000,100):
        _, data = _json(session, '/xapi/v1/Groups?$top=100&$skip='+str(skip)+'&$select='+','.join(fields))
        rows = data.get('value') if isinstance(data,dict) else None
        if not isinstance(rows,list) or any(not isinstance(r,dict) for r in rows):
            raise Problem(502,'Unexpected department configuration response')
        output.extend({k:r[k] for k in fields if k in r} for r in rows)
        if len(rows)<100:
            return output
    raise Problem(409,'Too many departments to list safely')


def department_timezone_context(session):
    """Read native catalogue and global timezone independently; no writes."""
    result = {'globalTimeZoneId':None,'globalLoaded':False,'timeZones':[],'catalogueLoaded':False}
    try:
        _, data = _json(session,'/xapi/v1/OfficeHours?$select=TimeZoneId')
        if isinstance(data,dict) and isinstance(data.get('TimeZoneId'),str):
            result.update(globalTimeZoneId=data['TimeZoneId'],globalLoaded=True)
    except (urllib.error.URLError,TimeoutError,ValueError,Problem):
        pass
    try:
        zones=[]
        for skip in range(0,10000,100):
            _, data = _json(session,'/xapi/v1/Defs/TimeZones?$top=100&$skip='+str(skip))
            rows=data.get('value') if isinstance(data,dict) else None
            if not isinstance(rows,list):break
            zones.extend({k:r[k] for k in ('Id','Name','IanaName','WindowsName') if isinstance(r.get(k),str)} for r in rows if isinstance(r,dict) and isinstance(r.get('Id'),str))
            if len(rows)<100:
                result.update(timeZones=zones,catalogueLoaded=True)
                break
    except (urllib.error.URLError,TimeoutError,ValueError,Problem):
        pass
    return result


def configured_digits(session):
    """Read exact ENL through named function, exact filter, then legacy search."""
    paths = ("/xapi/v1/Parameters/Pbx.GetParameterByName(name=%27ENL%27)",
             "/xapi/v1/Parameters?$filter=Name%20eq%20%27ENL%27&$select=Name,Value",
             "/xapi/v1/Parameters?$search=%22ENL%22&$select=Name,Value")
    for index, path in enumerate(paths):
        try:
            _, data = _json(session,path)
        except urllib.error.HTTPError as ex:
            # ENL is optional for draft previews only. No creation commit is permitted.
            if ex.code in (400,401,403,404,405,422,500,501): continue
            if ex.code in (408,429,502,503,504): return None
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            # Do not retry a slow/unreachable parameter endpoint three times.
            return None
        # Only the exact named function can legitimately return a scalar value.
        if index == 0:
            scalar = data.get('value') if isinstance(data,dict) and 'Name' not in data else data
            if type(scalar) in (str,int) and str(scalar) in ('2','3','4','5'):
                return int(scalar)
        if not isinstance(data,dict): continue
        rows = data.get('value') if 'value' in data else [data]
        if not isinstance(rows,list): continue
        values=[str(r.get('Value')) for r in rows if isinstance(r,dict) and r.get('Name')=='ENL']
        if len(values)>1 or (values and values[0] not in ('2','3','4','5')): return None
        if len(values)==1: return int(values[0])
    return None


def numbering_info(session, users=None):
    digits=configured_digits(session)
    if digits is not None:
        return {'digits':digits,'source':'ENL','verified':True}
    rows=all_users(session) if users is None else users
    numbers=[str(u.get('Number','')) for u in rows]
    # All imported user numbers must have a consistent supported length.
    lengths={len(n) for n in numbers if re.fullmatch(r'[0-9]{2,5}',n)}
    if numbers and len(lengths)==1 and all(re.fullmatch(r'[0-9]{2,5}',n) for n in numbers):
        return {'digits':lengths.pop(),'source':'imported-users','verified':False}
    return {'digits':None,'source':'unavailable','verified':False}


def _clean_user(value):
    if not isinstance(value, dict) or set(value) - {'Number', 'FirstName', 'LastName', 'EmailAddress', 'GroupId', 'MobileNumber', 'OutboundCallerID', 'RoleName'}:
        raise Problem(400, 'Unexpected extension fields')
    number = value.get('Number')
    if not isinstance(number, str) or not re.fullmatch(r'[1-9][0-9]{1,4}', number):
        raise Problem(400, 'Extension number must have 2–5 digits')
    given, family = value.get('FirstName'), value.get('LastName')
    if any(not isinstance(x, str) or not x.strip() or len(x.strip()) > 80 for x in (given, family)):
        raise Problem(400, 'First and last names are required (80 characters maximum)')
    email = value.get('EmailAddress', '')
    if not isinstance(email, str) or len(email)>254 or (email and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email)):
        raise Problem(400, 'Invalid email address')
    group = value.get('GroupId')
    if type(group) is not int or group < 1:
        raise Problem(400, 'Select an existing department')
    mobile = value.get('MobileNumber','')
    caller = value.get('OutboundCallerID','')
    role = value.get('RoleName','users')
    if not isinstance(mobile,str) or len(mobile)>80 or (mobile.strip() and not re.fullmatch(r'[0-9+() -]+',mobile.strip())):
        raise Problem(400,'Invalid mobile number')
    if not isinstance(caller,str) or len(caller)>80 or (caller.strip() and not re.fullmatch(r'[A-Za-z0-9+() -]+',caller.strip())):
        raise Problem(400,'Invalid outbound caller ID')
    if not isinstance(role,str) or role not in CREATE_ROLES:
        raise Problem(400,'Invalid user role')
    return {'Number': number, 'FirstName': given.strip(), 'LastName': family.strip(),
            'EmailAddress': email.strip(), 'GroupId': group, 'MobileNumber':mobile.strip(),
            'OutboundCallerID':caller.strip(), 'RoleName':role}


def _clean_changes(value, allow_phone_preview=False):
    allowed = ALLOWED_CHANGES | (PREVIEW_PHONE_FIELDS if allow_phone_preview else set())
    if not isinstance(value, dict) or not value or not set(value).issubset(allowed):
        raise Problem(400, 'Select at least one supported bulk-edit field')
    changes = {}
    for name, val in value.items():
        if not isinstance(val, str) or len(val)>254:
            raise Problem(400, 'Invalid bulk-edit field')
        val = val.strip()
        if name in PREVIEW_PHONE_FIELDS:
            # Caller ID follows the existing dedicated caller-ID tool's numeric policy.
            # Mobile permits conventional formatting, but requires a real digit sequence.
            if name == 'MobileNumber':
                valid = len(val)<=32 and bool(re.fullmatch(r'\+?[0-9() -]+',val)) and 3<=len(re.sub(r'[^0-9]','',val))<=20
            else:
                valid = bool(re.fullmatch(r'\+?[0-9]{3,20}',val))
            if val and not valid:
                raise Problem(400,'Invalid mobile number or caller ID; caller ID requires 3–20 digits and optional leading +')
            changes[name]=val
            continue
        if name != 'EmailAddress' and (not val or len(val)>80):
            raise Problem(400, 'First and last name cannot be blank')
        if name == 'EmailAddress' and val and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',val):
            raise Problem(400, 'Invalid email address')
        changes[name] = val
    return changes


def _snapshot(u):
    return {field: u.get(field) for field in ('Id', 'Number', 'FirstName', 'LastName', 'EmailAddress')}



def phone_write_enabled():
    return os.getenv('PBX_PILOT_PHONE_WRITES_ENABLED','0') == '1'


def _review_phone_fields(session, before, changes_by_user):
    if not any(PREVIEW_PHONE_FIELDS & set(changes) for changes in changes_by_user):
        return
    rich = {u.get('Id'):u for u in all_users(session,include_groups=True)}
    for old, changes in zip(before,changes_by_user):
        fields = PREVIEW_PHONE_FIELDS & set(changes)
        if not fields: continue
        details = rich.get(old['Id'],{})
        if _snapshot(details)!=old or not fields.issubset(details):
            raise Problem(409,'Current phone fields could not be verified; refresh before reviewing')
        # Include every loaded phone field to detect unrelated changes, without
        # treating a property that was never returned as an empty number.
        old.update({f:details[f] for f in PREVIEW_PHONE_FIELDS if f in details})


def _matches_review(row, expected):
    return isinstance(row,dict) and all(k in row and row[k]==v for k,v in expected.items())


def _matches_readback(row, expected):
    # 3CX may represent a cleared optional field as null or an empty string.
    # An absent property is not proof of a successful clear.
    return isinstance(row,dict) and all(k in row and (row[k] or '')==(v or '') for k,v in expected.items())


def _sole_standard_membership(session, uid):
    """Read the complete live membership to prevent dropping roles or secondary groups.

    This safe first release only moves users with exactly one department and
    the standard ``users`` role. Other memberships require explicit design.
    """
    _, detail = _json(session, f'/xapi/v1/Users({uid})?$expand=Groups($expand=Rights)')
    if not isinstance(detail, dict) or not isinstance(detail.get('Groups'), list):
        raise Problem(409, '3CX did not return department membership; no write was attempted')
    memberships = detail['Groups']
    if len(memberships) != 1:
        raise Problem(409, 'Department bulk move supports users in exactly one department; review multi-department users in 3CX')
    member = memberships[0]
    if not isinstance(member, dict) or type(member.get('GroupId')) is not int or member['GroupId'] <= 0:
        raise Problem(409, 'Department membership could not be verified')
    rights = member.get('Rights')
    if not isinstance(rights, dict) or not isinstance(rights.get('RoleName'),str):
        raise Problem(409, '3CX did not return expanded department rights; no write was attempted')
    if rights.get('RoleName') != 'users':
        raise Problem(409, 'Department bulk move is restricted to users with the standard User role')
    return {'GroupId': member['GroupId'], 'RoleName': 'users'}


def _validated_ids(ids):
    if (not isinstance(ids,list) or not 1 <= len(ids) <= MAX_BATCH
        or any(type(i) is not int or i <= 0 for i in ids) or len(set(ids)) != len(ids)):
        raise Problem(400, 'Select 1–25 distinct existing users')
    return ids

def prepare(session, proposal):
    if not isinstance(proposal, dict) or set(proposal) - {'action', 'users', 'ids', 'changes', 'edits', 'GroupId'}:
        raise Problem(400, 'Unexpected operation fields')
    action = proposal.get('action')
    live = all_users(session)
    if action == 'create':
        users = proposal.get('users')
        if not isinstance(users, list) or not 1 <= len(users) <= MAX_BATCH:
            raise Problem(400, 'Create between 1 and 25 extensions')
        clean = [_clean_user(u) for u in users]
        numbers = [u['Number'] for u in clean]
        if len(set(numbers)) != len(numbers):
            raise Problem(409, 'Duplicate extension numbers in the proposed batch')
        existing = {str(u.get('Number')) for u in live}
        if any(n in existing for n in numbers):
            raise Problem(409, 'An extension number is already in use on this PBX')
        numbering = numbering_info(session, live)
        digits = numbering['digits']
        if digits is None:
            raise Problem(409,'Configured ENL unavailable and imported users have no consistent extension length; creation review is blocked')
        if any(len(n)!=digits for n in numbers):
            raise Problem(400,'Extension number does not match configured ENL or inferred draft length')
        groups = {g.get('Id'): g for g in all_groups(session) if not re.match(r'^_+favou?rites_+',str(g.get('Name','')).strip(),re.I)}
        if any(u['GroupId'] not in groups for u in clean):
            raise Problem(409, 'Department not found; refresh the department list')
        planned = []
        for u in clean:
            g = groups[u['GroupId']]
            planned.append({**u, 'department': g.get('Name')})
        return {'action': action, 'users': clean, 'preview': planned, 'count': len(planned), 'numbering':numbering}
    if action == 'bulk-department':
        # Isolated from normal text editing until Groups PATCH behavior is
        # verified against the actual target 3CX Update 10 release.
        if set(proposal) != {'action','ids','GroupId'}:
            raise Problem(400,'Department changes must be reviewed separately from name and email edits')
        ids = _validated_ids(proposal.get('ids'))
        gid = proposal.get('GroupId')
        if type(gid) is not int or gid <= 0:
            raise Problem(400, 'Choose a valid destination department')
        departments = {g.get('Id'):g for g in all_groups(session)}
        target = departments.get(gid)
        if not target:
            raise Problem(409, 'Destination department is no longer available; refresh')
        by_id = {u.get('Id'):u for u in live}
        if any(uid not in by_id for uid in ids):
            raise Problem(409, 'An extension is missing; refresh the user list')
        before=[]
        preview=[]
        for uid in ids:
            membership=_sole_standard_membership(session,uid)
            if membership['GroupId'] not in departments:
                raise Problem(409, 'Current department cannot be verified')
            if membership['GroupId']==gid:
                raise Problem(400, 'One or more selected extensions are already in the destination department')
            base=_snapshot(by_id[uid])
            before.append({'user':base,'membership':membership})
            old_name=departments[membership['GroupId']].get('Name')
            preview.append({'before':{**base,'Department':old_name},
                            'after':{**base,'Department':target.get('Name')},
                            'warning':'Changes department membership, which may change inherited office hours, timezone and language'})
        return {'action':action, 'ids':ids,'GroupId':gid,'targetName':target.get('Name'),
                'before':before,'preview':preview,'count':len(ids)}
    if action == 'edit-extensions':
        edits = proposal.get('edits')
        if not isinstance(edits,list) or not 1 <= len(edits) <= MAX_BATCH:
            raise Problem(400, 'Edit between 1 and 25 imported extensions per review')
        checked = []
        ids = []
        for edit in edits:
            if not isinstance(edit,dict) or set(edit) != {'Id','changes'}:
                raise Problem(400,'Expected extension ID and changed fields only')
            uid = edit['Id']
            if type(uid) is not int or uid <= 0:
                raise Problem(400,'Invalid extension ID')
            ids.append(uid)
            checked.append({'Id':uid,'changes':_clean_changes(edit['changes'],allow_phone_preview=True)})
        if len(set(ids)) != len(ids):
            raise Problem(409, 'Duplicate user IDs in extension edits')
        by_id = {u.get('Id'):u for u in live}
        if any(uid not in by_id for uid in ids):
            raise Problem(409, 'One or more imported extensions no longer exist; refresh')
        before = [_snapshot(by_id[uid]) for uid in ids]
        _review_phone_fields(session,before,[e['changes'] for e in checked])
        # No-op edits must not be sent as arbitrary writes.
        if any(all((str(old.get(k) or '').strip() == str(v).strip())
                   for k,v in e['changes'].items()) for e,old in zip(checked,before)):
            raise Problem(400,'At least one selected extension has no changed fields')
        preview = [{'before':old,'after':{**old,**edit['changes']}}
                   for old,edit in zip(before,checked)]
        return {'action':action,'edits':checked,'before':before,'preview':preview,'count':len(checked)}
    if action == 'bulk-update':
        ids = proposal.get('ids')
        if not isinstance(ids, list) or not 1 <= len(ids) <= MAX_BATCH or any(type(i) is not int or i <= 0 for i in ids) or len(set(ids)) != len(ids):
            raise Problem(400, 'Select 1–25 distinct users to edit')
        changes = _clean_changes(proposal.get('changes'),allow_phone_preview=True)
        by_id = {u.get('Id'): u for u in live}
        if any(i not in by_id for i in ids):
            raise Problem(409, 'Selected user no longer exists; refresh users')
        before = [_snapshot(by_id[i]) for i in ids]
        _review_phone_fields(session,before,[changes]*len(before))
        after = [{**u, **changes} for u in before]
        return {'action': action, 'ids': ids, 'changes': changes, 'before': before,
                'preview': [{'before': b, 'after': a} for b, a in zip(before,after)], 'count': len(ids)}
    raise Problem(400, 'Unsupported operation')


def commit(session, plan):
    """One-shot execution, no retries and no delete/recreate fallback."""
    results = []
    if plan['action'] == 'create':
        raise Problem(403, 'Creation writes remain locked pending system-wide extension availability and live field validation')
    elif plan['action'] == 'bulk-department':
        # Preflight the ENTIRE batch before the first mutation. Don't retry
        # after an unknown outcome or silently change an elevated role.
        groups={g.get('Id'):g for g in all_groups(session)}
        destination=groups.get(plan['GroupId'])
        if not destination or destination.get('Name') != plan['targetName']:
            raise Problem(409,'Target department changed since review; prepare again')
        current={u.get('Id'):u for u in all_users(session)}
        for uid, old in zip(plan['ids'],plan['before']):
            if uid not in current or _snapshot(current[uid]) != old['user']:
                raise Problem(409,'Extension details changed since review; prepare again')
            if _sole_standard_membership(session,uid) != old['membership']:
                raise Problem(409,'Department membership or role changed since review; prepare again')
        for uid,old in zip(plan['ids'],plan['before']):
            number=str(old['user']['Number'])
            try:
                # Revalidate each record immediately before its own PATCH too,
                # since batches are not atomic and 3CX can change mid-flight.
                latest={u.get('Id'):u for u in all_users(session)}.get(uid)
                if latest is None or _snapshot(latest) != old['user'] or _sole_standard_membership(session,uid) != old['membership']:
                    raise Problem(409, 'Extension or department changed during batch; inspect before retrying')
                # The approved XAPI surface is PATCH Users(Id) with Groups.
                # Restrict the payload to Id and the SINGLE approved membership;
                # never pass arbitrary full user objects from 3CX to PATCH.
                body={'Id':uid,'Groups':[{'GroupId':plan['GroupId'],
                                          'Rights':{'RoleName':'users'}}]}
                code,_=_json(session,f'/xapi/v1/Users({uid})','PATCH',body)
                _,detail=_json(session,f'/xapi/v1/Users({uid})?$expand=Groups($expand=Rights)')
                members=detail.get('Groups') if isinstance(detail,dict) else None
                valid=(isinstance(members,list) and len(members)==1 and
                       isinstance(members[0],dict) and members[0].get('GroupId')==plan['GroupId'] and
                       isinstance(members[0].get('Rights'),dict) and
                       members[0]['Rights'].get('RoleName')=='users')
                verified=all_users(session)
                after=next((u for u in verified if u.get('Id')==uid),None)
                valid=bool(valid and after and _snapshot(after)==old['user'])
                results.append({'number':number,'id':uid,'ok':valid,'httpStatus':code,
                                'detail':'Department membership and User role verified' if valid else
                                         'Membership or unrelated field differs; inspect 3CX before retrying'})
                if not valid:break
            except (urllib.error.HTTPError,Problem) as ex:
                results.append({'number':number,'id':uid,'ok':False,
                                'httpStatus':getattr(ex,'code',getattr(ex,'status',502)),
                                'detail':'Result uncertain: verify department and role in 3CX before retrying'})
                break
    elif plan['action'] in ('edit-extensions','bulk-update'):
        inline = plan['action']=='edit-extensions'
        edits = plan['edits'] if inline else [{'Id':uid,'changes':plan['changes']} for uid in plan['ids']]
        phone = any(PREVIEW_PHONE_FIELDS & set(e['changes']) for e in edits)
        if phone and not phone_write_enabled():
            raise Problem(403,'Phone and caller ID writes remain locked; enable the explicit demo phone-write policy')
        # The HTTP handler additionally requires an authenticated one-shot approval,
        # exact demo host and allowlisted extensions. Do not enable phone writes
        # via the legacy single-extension or dedicated caller-ID modes.
        if phone:
            allow = os.getenv('PBX_PILOT_USER_WRITE_NUMBERS','').split(',')
            target = pilot_target_host()
            if (not target or session.get('host') != target or session.get('base') != 'https://' + target
                or os.getenv('PILOT_WRITES_UNLOCKED')!='1' or os.getenv('PBX_LIVE_WRITE_ENABLED')!='1'
                or not 1<=len(allow)<=25 or len(set(allow))!=len(allow)
                or any(not re.fullmatch(r'[1-9][0-9]{1,4}',n) for n in allow)
                or any(old.get('Number') not in allow for old in plan['before'])):
                raise Problem(403,'Phone writes require the demo extension allowlist')
        def current_users():
            return {u.get('Id'):u for u in all_users(session,include_groups=phone)}
        # Revalidate the entire batch before the first PATCH, including reviewed phone fields.
        current=current_users()
        if any(not _matches_review(current.get(edit['Id']),old) for edit,old in zip(edits,plan['before'])):
            raise Problem(409,'Imported extensions changed after review; refresh and prepare again')
        for edit,old in zip(edits,plan['before']):
            uid=edit['Id']; number=str(old['Number']); changes=edit['changes']
            try:
                if not _matches_review(current_users().get(uid),old):
                    raise Problem(409,'Extension changed during batch')
                # Only explicit changed fields are sent. Never echo an entire user object.
                # The UI uses MobileNumber, but the XAPI User entity uses Mobile.
                # Translate only at the transport boundary; review/read-back stay canonical.
                payload = {('Mobile' if k == 'MobileNumber' else k): v for k, v in changes.items()}
                code,_=_json(session,f'/xapi/v1/Users({uid})','PATCH',payload)
                after=current_users().get(uid)
                expected={**old,**changes}
                ok=bool(code in (200,204) and _matches_readback(after,expected))
                results.append({'number':number,'id':uid,'ok':ok,'httpStatus':code,
                                'detail':'Verified, only selected fields changed' if ok else
                                         'Update attempted; read-back differs or field missing. Inspect PBX.'})
                if not ok:break
            except Exception as ex:
                # Timeout, network error or malformed response can follow a successful PATCH.
                # Report uncertain outcome and never retry or proceed with the rest of the batch.
                results.append({'number':number,'id':uid,'ok':False,
                                'httpStatus':getattr(ex,'code',getattr(ex,'status',502)),
                                'detail':'Result uncertain: check the PBX before retrying'})
                break
    else:
        raise Problem(400,'Unknown operation')
    return {'action':plan['action'], 'results':results,
            'applied':sum(1 for r in results if r['ok']), 'requested':plan['count'],
            'complete':len(results)==plan['count'] and all(r['ok'] for r in results)}
