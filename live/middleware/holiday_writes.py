"""Staged 3CX Holiday write service. Disabled by default; demo only.

Imported by Central Middleware's handler. Never expose it directly to the Internet.
Does not store PBX tokens or 1Password secrets in audit records.
"""
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import fcntl
import contextlib
import time
import urllib.error
import urllib.request
import pbx_transport

def configured_host():
    host = os.getenv('HOLIDAY_WRITE_ALLOWED_HOST', '').strip().lower().rstrip('.')
    return host if re.fullmatch(r'(?=.{1,253}\Z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', host) else ''


def configured_customer_uuid():
    return os.getenv('HOLIDAY_WRITE_CUSTOMER_UUID', '').strip()


TTL = 180
MAX_BODY = 8192

class HolidayWriteError(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message
        super().__init__(message)


def enabled():
    return bool(os.getenv('HOLIDAY_WRITES_ENABLED') == '1'
                and os.getenv('HOLIDAY_WRITES_DEMO_ONLY') == '1'
                and configured_host() and configured_customer_uuid())


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()


def fingerprint(obj):
    return hashlib.sha256(canonical(obj)).hexdigest()


def snapshot(holiday):
    fields = ('Id','Group','Name','Day','Month','Year','DayEnd','MonthEnd','YearEnd',
              'IsRecurrent','TimeOfStartDate','TimeOfEndDate','HolidayPrompt')
    return {key: holiday.get(key) for key in fields}


def audit(db_path, action, session, details, outcome):
    # Record only fixed metadata; no arbitrary form input or authentication secrets.
    with sqlite3.connect(db_path, timeout=10) as db:
        db.execute('''CREATE TABLE IF NOT EXISTS holiday_write_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            at TEXT NOT NULL, event TEXT NOT NULL, customer_uuid TEXT NOT NULL,
            pbx_host TEXT NOT NULL, department_id INTEGER NOT NULL,
            holiday_id INTEGER, proposal_id TEXT, outcome TEXT NOT NULL,
            details_json TEXT NOT NULL)''')
        db.execute('''INSERT INTO holiday_write_audit
            (at,event,customer_uuid,pbx_host,department_id,holiday_id,proposal_id,outcome,details_json)
            VALUES (?,?,?,?,?,?,?,?,?)''', (
            dt.datetime.now(dt.timezone.utc).isoformat(),action,session['customerUUID'],
            session['host'],details['departmentId'],details.get('holidayId'),
            details.get('proposalId'),outcome,canonical({k:v for k,v in details.items()
              if k in ('action','departmentId','holidayId','proposalId','httpStatus','reason')}).decode()))
        db.commit()


def exchange(session, method, endpoint, payload=None):
    # Keep all 3CX reads and writes behind the same pinned-DNS HTTPS transport.
    if not isinstance(endpoint,str) or not endpoint.startswith('/xapi/v1/'):
        raise HolidayWriteError(400,'Invalid XAPI endpoint')
    headers={'Authorization':'Bearer '+session['token'],'Accept':'application/json',
             'Ngsw-Bypass':'bypass'}
    data=None
    if payload is not None:
        data=canonical(payload)
        headers['Content-Type']='application/json'
    code,raw,_=pbx_transport.request_bytes(session['base']+endpoint,method=method,
        headers=headers,data=data,timeout=20,max_bytes=1_000_000)
    return code,(json.loads(raw) if raw.strip() else None)


def as_duration(t):
    if not isinstance(t,str) or len(t)!=5 or t[2]!=':':
        raise HolidayWriteError(400,'Invalid holiday time')
    h,m = int(t[:2]),int(t[3:])
    if not (0<=h<=23 and 0<=m<=59):raise HolidayWriteError(400,'Invalid holiday time')
    return f'PT{h}H{m}M' if h or m else 'PT0S'


def holiday_payload(p, group_number):
    start=dt.date.fromisoformat(p['startDate'])
    end=dt.date.fromisoformat(p['endDate'])
    recurrent=p['recurrence']=='annually'
    if recurrent and start.year != end.year:
        raise HolidayWriteError(400,'Cross-year annual ranges require separate validation')
    if recurrent and (start.month,start.day)>(end.month,end.day):
        raise HolidayWriteError(400,'Annual end date precedes start')
    if p['allDay']:
        time_start,time_end='PT0S','PT23H59M'
    else:
        time_start,time_end=as_duration(p['startTime']),as_duration(p['endTime'])
    return {'Group':group_number,'Name':p['name'],'Day':start.day,'Month':start.month,
            'Year':0 if recurrent else start.year,'DayEnd':end.day,'MonthEnd':end.month,
            'YearEnd':0 if recurrent else end.year,'IsRecurrent':recurrent,
            'TimeOfStartDate':time_start,'TimeOfEndDate':time_end,
            'HolidayPrompt':p['prompt']}


def check_session(session):
    if not enabled():raise HolidayWriteError(403,'Holiday writes are disabled')
    # Fail closed: internal key, 3CX token, and customer UUID are not operator identity.
    # A trusted server-side gate supplies a fixed, configured-customer audit identity; never from JSON.
    operator=session.get('verifiedOperator')
    if not isinstance(operator,dict) or operator.get('provider')!='local-demo' or not isinstance(operator.get('subject'),str) or not operator['subject']:
        raise HolidayWriteError(403,'Verified operator identity is required')
    allowed=operator.get('holidayWriteCustomerUUIDs')
    if not isinstance(allowed,(list,tuple)) or session.get('customerUUID') not in allowed:
        raise HolidayWriteError(403,'Operator is not authorised for this customer')
    target_host = configured_host()
    target_uuid = configured_customer_uuid()
    if (session.get('customerUUID'),session.get('host'),session.get('base')) != (
            target_uuid, target_host, 'https://' + target_host):
        raise HolidayWriteError(403,'Only the configured holiday-write PBX is permitted')


def get_current(session, holiday_id):
    try:
        status,obj=exchange(session,'GET',f'/xapi/v1/Holidays({holiday_id})')
    except urllib.error.HTTPError as exc:
        if exc.code==404:return None
        raise
    if status!=200 or not isinstance(obj,dict) or obj.get('Id')!=holiday_id:
        raise HolidayWriteError(502,'Invalid holiday read-back')
    return obj


def get_group(session, department_id):
    status, group=exchange(session,'GET',f'/xapi/v1/Groups({department_id})')
    if status!=200 or not isinstance(group,dict) or group.get('Id')!=department_id:
        raise HolidayWriteError(409,'Department not found')
    number=group.get('Number')
    if not isinstance(number,str) or not number.startswith('GRP'):
        raise HolidayWriteError(403,'Unsupported department type')
    return number



# v0.5.1: persistent proposals and durable operation state. The operator record
# must be supplied by a future trusted Entra verifier, never from request JSON.
PROPOSAL_SCHEMA = '''
CREATE TABLE IF NOT EXISTS holiday_write_proposals_v051 (
 proposal_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL, session_hash TEXT NOT NULL,
 operator_sub TEXT NOT NULL, customer_uuid TEXT NOT NULL, pbx_base TEXT NOT NULL,
 department_id INTEGER NOT NULL, group_number TEXT NOT NULL,
 action TEXT NOT NULL, holiday_id INTEGER, before_json TEXT,
 after_json TEXT, status TEXT NOT NULL, last_error TEXT);
CREATE INDEX IF NOT EXISTS idx_hwp_v051_expires ON holiday_write_proposals_v051(expires_at);
CREATE TABLE IF NOT EXISTS holiday_write_operations_v051 (
 proposal_id TEXT PRIMARY KEY, updated_at TEXT NOT NULL,
 status TEXT NOT NULL, holiday_id INTEGER, http_status INTEGER,
 FOREIGN KEY(proposal_id) REFERENCES holiday_write_proposals_v051(proposal_id));
'''


def _session_hash(sid):
    if not isinstance(sid,str) or len(sid)<20:
        raise HolidayWriteError(403,'Valid PBX session required')
    return hashlib.sha256(sid.encode('utf-8')).hexdigest()


def _connect(db_path):
    db=sqlite3.connect(str(db_path), timeout=30, isolation_level=None)
    db.execute('PRAGMA busy_timeout=30000')
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(PROPOSAL_SCHEMA)
    return db


def _audit_tx(db, event, item, outcome):
    # Audit changes in same transaction as proposal state changes.
    db.execute('''CREATE TABLE IF NOT EXISTS holiday_write_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL, event TEXT NOT NULL, customer_uuid TEXT NOT NULL,
        pbx_host TEXT NOT NULL, department_id INTEGER NOT NULL,
        holiday_id INTEGER, proposal_id TEXT, outcome TEXT NOT NULL,
        details_json TEXT NOT NULL)''')
    db.execute('''INSERT INTO holiday_write_audit
       (at,event,customer_uuid,pbx_host,department_id,holiday_id,proposal_id,outcome,details_json)
       VALUES (?,?,?,?,?,?,?,?,?)''',(
        dt.datetime.now(dt.timezone.utc).isoformat(), event, item['customer_uuid'],
        configured_host(), item['department_id'], item['holiday_id'], item['proposal_id'],
        outcome, canonical({'action':item['action'],'proposalId':item['proposal_id']}).decode()))


def _transition(db_path, item, state, *, holiday_id=None, http_status=None, error=None):
    with contextlib.closing(_connect(db_path)) as db:
        db.execute('BEGIN IMMEDIATE')
        try:
            db.execute('''UPDATE holiday_write_proposals_v051
                SET status=?,last_error=? WHERE proposal_id=?''',
                (state,error,item['proposal_id']))
            db.execute('''INSERT INTO holiday_write_operations_v051
                (proposal_id,updated_at,status,holiday_id,http_status) VALUES (?,?,?,?,?)
                ON CONFLICT(proposal_id) DO UPDATE SET
                updated_at=excluded.updated_at,status=excluded.status,
                holiday_id=excluded.holiday_id,http_status=excluded.http_status''',
                (item['proposal_id'],dt.datetime.now(dt.timezone.utc).isoformat(),
                 state,holiday_id if holiday_id is not None else item['holiday_id'],http_status))
            logged={**item,'holiday_id':holiday_id if holiday_id is not None else item['holiday_id']}
            _audit_tx(db,'commit',logged,state)
            db.commit()
        except Exception:
            db.rollback()
            raise


@contextlib.contextmanager
def _pbx_lock(db_path):
    # Advisory Linux file lock covers processes sharing the same /data mount.
    # An application-level PBX lock, not a distributed lock across servers.
    fd=os.open(str(db_path)+'.pbx-write.lock',os.O_CREAT|os.O_RDWR,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        yield
    finally:
        fcntl.flock(fd,fcntl.LOCK_UN)
        os.close(fd)


def _matching_create(session, proposed):
    """Detect an already-present identical holiday before creating a new one."""
    rows=[]
    for skip in range(0,10000,100):
        status,result=exchange(session,'GET',f'/xapi/v1/Holidays?$top=100&$skip={skip}')
        values=result.get('value') if isinstance(result,dict) else None
        if status!=200 or not isinstance(values,list):
            raise HolidayWriteError(502,'Cannot validate existing holidays')
        rows.extend(values)
        if len(values)<100:
            break
    else:
        raise HolidayWriteError(502,'Holiday enumeration limit exceeded')
    return [x for x in rows if all(x.get(k)==v for k,v in proposed.items())]


def prepare(session, proposed, validator, db_path, sid):
    check_session(session)
    p=validator(proposed)
    dept=p['departmentId']; action=p['action']
    number=get_group(session,dept)
    holiday_id=p.get('holidayId')
    before=None
    if action!='create':
        before=get_current(session,holiday_id)
        if not before or before.get('Group')!=number:
            raise HolidayWriteError(409,'Holiday changed. Refresh before reviewing.')
    after=None if action=='delete' else holiday_payload(p,number)
    if after is not None:
        validate_pbx_prompt(session, after['HolidayPrompt'])
    if action=='create' and _matching_create(session,after):
        raise HolidayWriteError(409,'Identical holiday already exists; inspect PBX')
    now=int(time.time())
    item={'proposal_id':secrets.token_urlsafe(24),'created_at':now,'expires_at':now+TTL,
          'session_hash':_session_hash(sid),
          'operator_sub':session['verifiedOperator']['subject'],
          'customer_uuid':session['customerUUID'],'pbx_base':session['base'],
          'department_id':dept,'group_number':number,'action':action,
          'holiday_id':holiday_id,'before_json':canonical(snapshot(before)).decode() if before else None,
          'after_json':canonical(after).decode() if after else None,'status':'prepared','last_error':None}
    with contextlib.closing(_connect(db_path)) as db:
        db.execute('BEGIN IMMEDIATE')
        try:
            # Uncertain create operations block an equivalent new create attempt.
            if action=='create':
                ambiguous=db.execute('''SELECT after_json FROM holiday_write_proposals_v051
                    WHERE customer_uuid=? AND action='create'
                    AND status IN ('submitting','uncertain','verification_failed')''',
                    (item['customer_uuid'],)).fetchall()
                if any(v[0]==item['after_json'] for v in ambiguous):
                    raise HolidayWriteError(409,'Prior create outcome unresolved; reconcile first')
            db.execute('''INSERT INTO holiday_write_proposals_v051
                (proposal_id,created_at,expires_at,session_hash,operator_sub,customer_uuid,
                pbx_base,department_id,group_number,action,holiday_id,before_json,
                after_json,status,last_error)
                VALUES (:proposal_id,:created_at,:expires_at,:session_hash,:operator_sub,
                :customer_uuid,:pbx_base,:department_id,:group_number,:action,
                :holiday_id,:before_json,:after_json,:status,:last_error)''',item)
            _audit_tx(db,'prepare',item,'prepared')
            db.commit()
        except Exception:
            db.rollback()
            raise
    return {'proposalId':item['proposal_id'],'expiresInSeconds':TTL,'action':action,
            'departmentId':dept,'holidayId':holiday_id,
            'before':snapshot(before) if before else None,'after':after,'applied':False,
            'warning':'Confirmation changes the connected demo PBX'}


def commit(session, payload, db_path, sid):
    check_session(session)
    if not isinstance(payload,dict) or set(payload)!={'proposalId','confirm'} or payload['confirm'] is not True:
        raise HolidayWriteError(400,'Explicit confirmation required')
    pid=payload['proposalId']
    if not isinstance(pid,str) or not 1<=len(pid)<=128:
        raise HolidayWriteError(400,'Invalid proposal')
    # Cross-process lock must cover the PBX GET, write and verification; it is
    # released on process death. Durable 'submitting' persists if process dies.
    with _pbx_lock(db_path):
        with contextlib.closing(_connect(db_path)) as db:
            db.row_factory=sqlite3.Row
            db.execute('BEGIN IMMEDIATE')
            try:
                row=db.execute('SELECT * FROM holiday_write_proposals_v051 WHERE proposal_id=?',(pid,)).fetchone()
                if not row:
                    raise HolidayWriteError(409,'Proposal missing or already consumed')
                item=dict(row)
                if (item['status']!='prepared' or item['expires_at']<=time.time()):
                    raise HolidayWriteError(409,'Proposal expired or previously submitted')
                if (not hmac.compare_digest(item['session_hash'],_session_hash(sid))
                        or item['customer_uuid']!=session['customerUUID']
                        or item['pbx_base']!=session['base']
                        or item['operator_sub']!=session['verifiedOperator']['subject']):
                    raise HolidayWriteError(403,'Proposal belongs to a different operator or session')
                db.execute("UPDATE holiday_write_proposals_v051 SET status='claimed' WHERE proposal_id=? AND status='prepared'",(pid,))
                _audit_tx(db,'commit',item,'claimed')
                db.commit()
            except Exception:
                db.rollback()
                raise
        action=item['action']; holiday_id=item['holiday_id']
        try:
            if get_group(session,item['department_id'])!=item['group_number']:
                raise HolidayWriteError(409,'Department mapping changed')
            if action!='create':
                current=get_current(session,holiday_id)
                if current is None or snapshot(current)!=json.loads(item['before_json']):
                    raise HolidayWriteError(409,'Holiday changed since review')
            else:
                if _matching_create(session,json.loads(item['after_json'])):
                    raise HolidayWriteError(409,'Identical holiday already exists')
        except HolidayWriteError:
            _transition(db_path,item,'conflict')
            raise
        except Exception:
            _transition(db_path,item,'preflight_failed')
            raise HolidayWriteError(502,'Preflight failed; no write submitted') from None
        if action!='delete':
            try:
                validate_pbx_prompt(session, json.loads(item['after_json']).get('HolidayPrompt',''))
            except HolidayWriteError:
                _transition(db_path,item,'conflict')
                raise
        # Mark submitting durably BEFORE making the network call.
        _transition(db_path,item,'submitting')
        after=json.loads(item['after_json']) if item['after_json'] is not None else None
        try:
            if action=='create':
                status,created=exchange(session,'POST','/xapi/v1/Holidays',after)
                if status!=201 or not isinstance(created,dict) or type(created.get('Id')) is not int:
                    raise HolidayWriteError(502,'Unexpected create response')
                holiday_id=created['Id']
            elif action=='edit':
                status,_=exchange(session,'PATCH',f'/xapi/v1/Holidays({holiday_id})',after)
                if status!=204:raise HolidayWriteError(502,'Unexpected update response')
            else:
                status,_=exchange(session,'DELETE',f'/xapi/v1/Holidays({holiday_id})')
                if status!=204:raise HolidayWriteError(502,'Unexpected delete response')
        except urllib.error.HTTPError as exc:
            # A concrete HTTP rejection still requires a PBX state check before
            # any new proposal; do not automatically retry.
            state='rejected' if exc.code in (400,401,403,404,409,412,422) else 'uncertain'
            _transition(db_path,item,state,http_status=exc.code)
            raise HolidayWriteError(502,f'PBX returned HTTP {exc.code}; inspect before retrying') from None
        except Exception:
            _transition(db_path,item,'uncertain')
            raise HolidayWriteError(502,'Write outcome uncertain; reconcile PBX state') from None
        try:
            current=get_current(session,holiday_id)
            valid=(current is None if action=='delete' else
                   current is not None and holiday_matches(current,after))
            if not valid:raise RuntimeError('Read-back mismatch')
        except Exception:
            _transition(db_path,item,'verification_failed',holiday_id=holiday_id)
            raise HolidayWriteError(502,'Write submitted but verification failed; reconcile first') from None
        _transition(db_path,item,'verified',holiday_id=holiday_id)
        return {'operation':action,'holidayId':holiday_id,'result':'verified','applied':True}


# v0.9.2a - Normalised 3CX holiday time verification
def _holiday_duration_seconds(value):
    import re

    if not isinstance(value, str):
        return None

    match = re.fullmatch(
        r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?",
        value
    )

    if not match or all(x is None for x in match.groups()):
        return None

    hours, minutes, seconds = (
        int(x or 0) for x in match.groups()
    )

    return hours * 3600 + minutes * 60 + seconds


def holiday_matches(current, expected):
    if not isinstance(current, dict):
        return False

    time_fields = {"TimeOfStartDate", "TimeOfEndDate"}

    for key, expected_value in expected.items():
        actual_value = current.get(key)

        if key in time_fields:
            expected_seconds = _holiday_duration_seconds(expected_value)
            actual_seconds = _holiday_duration_seconds(actual_value)

            if (
                expected_seconds is None
                or actual_seconds is None
                or expected_seconds != actual_seconds
            ):
                return False
        elif actual_value != expected_value:
            return False

    return True


"""v0.9.3 strict PBX prompt discovery and validation; no prompt uploads."""

def _hm093_valid_filename(name):
    import re
    return (isinstance(name, str) and 1 <= len(name) <= 255 and
            name.lower().endswith('.wav') and
            re.fullmatch(r'[^\\/\x00-\x1f\x7f]+', name) is not None and
            name not in ('.', '..'))


def pbx_file_prompts(session):
    """Return filename/display-name entries from this authenticated PBX; fail closed."""
    files = {}
    for skip in range(0, 2000, 100):
        status, obj = exchange(session, 'GET', f'/xapi/v1/CustomPrompts?$top=100&$skip={skip}')
        values = obj.get('value') if isinstance(obj, dict) else None
        if status != 200 or not isinstance(values, list) or len(values) > 100:
            raise HolidayWriteError(502, 'Cannot retrieve PBX prompt list')
        for item in values:
            if not isinstance(item, dict) or item.get('PromptType') != 'File':
                continue
            name = item.get('Filename')
            if not _hm093_valid_filename(name):
                continue
            display = item.get('DisplayName')
            files[name] = {'filename': name, 'displayName':
                           display if isinstance(display, str) and 0 < len(display) <= 200 else name}
        if len(values) < 100:
            return sorted(files.values(), key=lambda p: p['displayName'].casefold())
    raise HolidayWriteError(502, 'PBX prompt enumeration limit exceeded')


def validate_pbx_prompt(session, filename):
    """Validation is read-only and requires the name exist as a PBX File prompt."""
    if filename in (None, ''):
        return ''
    if not _hm093_valid_filename(filename):
        raise HolidayWriteError(400, 'Invalid PBX prompt filename')
    if filename not in {item['filename'] for item in pbx_file_prompts(session)}:
        raise HolidayWriteError(409, 'Selected PBX prompt no longer exists; refresh prompts')
    return filename

