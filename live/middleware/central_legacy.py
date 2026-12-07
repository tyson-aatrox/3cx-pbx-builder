from pathlib import Path
import datetime as dt
import holiday_writes
import shared_connection
import pbx_transport
import http.server
import ipaddress
import json
import os
import subprocess
import re
import secrets
import sqlite3
import hashlib
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from http.cookies import SimpleCookie
from threading import Lock, RLock
from collections import deque

PORT = int(os.environ.get('PORT','4217'))
API_KEY = Path(os.environ.get('CENTRAL_INTERNAL_KEY_FILE','/run/secrets/holiday_internal_key')).read_text(encoding='utf-8').strip() if Path(os.environ.get('CENTRAL_INTERNAL_KEY_FILE','/run/secrets/holiday_internal_key')).is_file() else ''
# Dedicated demo-only server-to-server write secret; never expose in browser JavaScript.
def load_demo_write_key():
    path = os.environ.get(
        'HOLIDAY_DEMO_WRITE_KEY_FILE',
        '/run/secrets/holiday_demo_write_key'
    )
    try:
        key = Path(path).read_text(encoding='utf-8').strip()
    except (OSError, UnicodeError):
        return ''

    return key if len(key) >= 32 else ''

DEMO_WRITE_KEY = load_demo_write_key()
SESSION_TTL = 1800
sessions = {}
lock = Lock()
audit_events=deque(maxlen=300)

def audit(action, outcome, customer=None, detail=None):
    event={"at":dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),"action":action,"outcome":outcome,"customerUUID":customer,"detail":detail}
    with lock:audit_events.appendleft(event)

MAX_BODY = 16384
AUDIT_DB = os.environ.get('AUDIT_DB', '/data/holiday_audit.sqlite3')
_audit_db_lock = Lock()

def persistent_audit(action, session, summary, outcome='validated'):
    # Never record bearer tokens, credentials, raw prompts or user supplied free-form secrets.
    with _audit_db_lock:
        with sqlite3.connect(AUDIT_DB, timeout=10) as db:
            db.execute('CREATE TABLE IF NOT EXISTS holiday_review_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, event TEXT NOT NULL, customer_uuid TEXT, pbx_host TEXT NOT NULL, department_id INTEGER, holiday_name TEXT, outcome TEXT NOT NULL, details_json TEXT NOT NULL)')
            db.execute('INSERT INTO holiday_review_audit (at,event,customer_uuid,pbx_host,department_id,holiday_name,outcome,details_json) VALUES (?,?,?,?,?,?,?,?)',(
                dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),action,
                session.get('customerUUID'), session['host'], summary.get('departmentId'),
                summary.get('name'),outcome,json.dumps(summary,sort_keys=True)))
            db.commit()

def holiday_review_payload(payload):
    if not isinstance(payload,dict): raise ValueError('Expected JSON object')
    allowed={'action','departmentId','holidayId','name','recurrence','startDate','endDate','allDay','startTime','endTime','prompt'}
    if set(payload)-allowed:raise ValueError('Unexpected holiday fields')
    action=payload.get('action')
    if action not in ('create','edit','delete'):raise ValueError('action must be create, edit or delete')
    department_id=payload.get('departmentId')
    if type(department_id) is not int or not 0<=department_id<=2**31-1:raise ValueError('Invalid department ID')
    holiday_id=payload.get('holidayId')
    if action in ('edit','delete') and (type(holiday_id) is not int or holiday_id<0):raise ValueError('Existing holiday ID required')
    if action=='create' and holiday_id is not None:raise ValueError('Create must not specify holiday ID')
    name=payload.get('name','')
    if not isinstance(name,str) or not 1<=len(name.strip())<=120:raise ValueError('Holiday name required (up to 120 characters)')
    name=name.strip()
    if any(ord(c)<32 for c in name):raise ValueError('Holiday name contains invalid characters')
    if action=='delete':
        return {'action':action,'departmentId':department_id,'holidayId':holiday_id,'name':name,'writesEnabled':False}
    recurrence=payload.get('recurrence')
    if recurrence not in ('once','annually'):raise ValueError('Invalid recurrence')
    def parse_date(value):
        if not isinstance(value,str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}',value):raise ValueError('Date must be YYYY-MM-DD')
        return dt.date.fromisoformat(value)
    start=parse_date(payload.get('startDate'))
    end=parse_date(payload.get('endDate') or payload.get('startDate'))
    if end<start:raise ValueError('End date must be on or after start date')
    if (end-start).days>366:raise ValueError('Holiday may not span more than 366 days')
    if recurrence=='annually' and (start.month,start.day)>(end.month,end.day) and end.year==start.year:
        raise ValueError('Annual date range is inconsistent')
    all_day=payload.get('allDay')
    if type(all_day) is not bool:raise ValueError('allDay must be true or false')
    def parse_time(value):
        if not isinstance(value,str) or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d',value):raise ValueError('Time must be 24-hour HH:MM')
        return dt.time.fromisoformat(value)
    if all_day:
        if payload.get('startTime') not in (None,'') or payload.get('endTime') not in (None,''):
            raise ValueError('Whole-day holidays must not supply times')
        st=et=None
    else:
        st=parse_time(payload.get('startTime'));et=parse_time(payload.get('endTime'))
        if start==end and et<=st:raise ValueError('End time must be later than start time')
    prompt=payload.get('prompt','')
    if not isinstance(prompt,str) or len(prompt)>255 or any(ord(c)<32 for c in prompt):raise ValueError('Invalid prompt reference')
    return {'action':action,'departmentId':department_id,'holidayId':holiday_id,
        'name':name,'recurrence':recurrence,'startDate':start.isoformat(), 'endDate':end.isoformat(),
        'allDay':all_day,'startTime':st.isoformat(timespec='minutes') if st else None,
        'endTime':et.isoformat(timespec='minutes') if et else None,'prompt':prompt,
        'writesEnabled':False}


def response(h,status,obj,cookie=None):
    raw=json.dumps(obj).encode()
    h.send_response(status)
    h.send_header('Content-Type','application/json')
    h.send_header('Cache-Control','no-store')
    h.send_header('X-Content-Type-Options','nosniff')
    if cookie:h.send_header('Set-Cookie',cookie)
    h.send_header('Content-Length',str(len(raw)))
    h.end_headers();h.wfile.write(raw)

def clean_host(host):
    if not isinstance(host,str):raise ValueError('FQDN is required')
    host=host.strip()
    if not host or len(host)>253 or any(c in host for c in '/@?#\\') or not re.fullmatch(r'[a-zA-Z0-9.-]+',host):
        raise ValueError('Enter an FQDN without protocol or path')
    if not re.fullmatch(r'[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+',host):raise ValueError('Invalid FQDN')
    return host.lower()

def http_json(url,method='GET',payload=None,token=None):
    headers={'Accept':'application/json','Ngsw-Bypass':'bypass'}
    raw=None
    if payload is not None:
        raw=json.dumps(payload).encode();headers['Content-Type']='application/json'
    if token:headers['Authorization']='Bearer '+token
    _,body,response_headers=pbx_transport.request_bytes(
        url,method=method,headers=headers,data=raw,timeout=12,max_bytes=4*1024*1024)
    return json.loads(body) if body.strip() else {},dict(response_headers)


# 1Password service-account token lives in a root-owned mounted file, never in the browser.
OP_TOKEN_FILE=os.environ.get('OP_TOKEN_FILE','/run/secrets/op_service_account_token')
OP_VAULT=os.environ.get('OP_VAULT','')
def op_command(*arguments):
    if not OP_VAULT: raise ValueError('1Password vault is not configured')
    try:
        token=open(OP_TOKEN_FILE,encoding='utf-8').read().strip()
    except OSError:raise ValueError('1Password token file is missing or unreadable')
    if not token:raise ValueError('1Password token is empty')
    env=dict(os.environ,OP_SERVICE_ACCOUNT_TOKEN=token)
    try:
        r=subprocess.run(['/usr/local/bin/op',*arguments,'--format=json'],capture_output=True,text=True,timeout=25,env=env,check=False)
    except (OSError,subprocess.TimeoutExpired):raise ValueError('1Password CLI is unavailable or timed out')
    if r.returncode:raise ValueError('1Password read failed. Check token and vault access')
    try:return json.loads(r.stdout)
    except json.JSONDecodeError:raise ValueError('Unexpected 1Password response')

def item_field(item,label):
    for field in item.get('fields',[]):
        if str(field.get('label','')).strip().casefold()==label.casefold():return str(field.get('value') or '').strip()
    return ''

def item_pbx_url(item):
    for entry in item.get('urls',[]):
        if isinstance(entry,dict) and entry.get('href'):
            return str(entry['href']).strip()
    return item_field(item,'PBX FQDN')

def parse_pbx_url(value):
    if not isinstance(value,str) or len(value)>350:raise ValueError('Invalid PBX FQDN field')
    u=urllib.parse.urlsplit(value.strip())
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.path not in ('','/') or u.query or u.fragment:raise ValueError('PBX FQDN must be an HTTPS base URL')
    host=clean_host(u.hostname)
    port=u.port or 443
    if not 1<=port<=65535:raise ValueError('Invalid HTTPS port')
    return host,port

# Cache only display metadata and UUID -> 1Password item ID (never passwords).
# This is per-process and resets on container restart.
CUSTOMER_CACHE_TTL = 120
_customer_cache = {"until": 0, "customers": [], "item_ids": {}}
_customer_cache_lock = RLock()

def op_customers():
    with _customer_cache_lock:
        if time.monotonic() < _customer_cache["until"]:
            return [dict(c) for c in _customer_cache["customers"]]
        rows=op_command('item','list','--vault',OP_VAULT)
        if not isinstance(rows,list):raise ValueError('Unexpected 1Password item list')
        customers=[]
        item_ids={}
        for row in rows[:500]:
            item_id=row.get('id')
            if not isinstance(item_id,str) or not item_id:continue
            item=op_command('item','get',item_id,'--vault',OP_VAULT)
            if item_field(item,'Inactive').casefold() in ('true','yes','1','on'):continue
            uuid=item_field(item,'Customer UUID');url=item_pbx_url(item)
            if not uuid or not url or uuid in item_ids:continue
            try:host,port=parse_pbx_url(url)
            except ValueError:continue
            customers.append({'customerUUID':uuid,'title':str(item.get('title',''))[:160],'host':host,'port':port})
            item_ids[uuid]=item_id
        _customer_cache.update(until=time.monotonic()+CUSTOMER_CACHE_TTL,customers=customers,item_ids=item_ids)
        return [dict(c) for c in customers]

def op_customer_credentials(uuid):
    # Always fetch credentials fresh, even if the customer list is cached.
    customers=op_customers()
    with _customer_cache_lock:
        item_id=_customer_cache['item_ids'].get(uuid)
    if not item_id:raise ValueError('Customer not found or inactive')
    item=op_command('item','get',item_id,'--vault',OP_VAULT)
    if item_field(item,'Customer UUID')!=uuid or item_field(item,'Inactive').casefold() in ('true','yes','1','on'):
        with _customer_cache_lock:_customer_cache['until']=0
        raise ValueError('Customer record changed; reload customers')
    host,port=parse_pbx_url(item_pbx_url(item))
    username=item_field(item,'username');password=item_field(item,'password')
    if not username or not password:raise ValueError('Customer missing System Owner credentials')
    title=str(item.get('title',''))[:160]
    return host,port,username,password,title

def get_cookie_sid(h):
    cookie=SimpleCookie()
    try:cookie.load(h.headers.get('Cookie',''))
    except Exception:return None
    sid=cookie.get('hm_mw_session')
    return sid.value if sid else None

def get_session(h):
    cookie=SimpleCookie()
    try:cookie.load(h.headers.get('Cookie',''))
    except Exception:return None
    sid=cookie.get('hm_mw_session')
    if not sid:return None
    with lock:
        s=sessions.get(sid.value)
        if not s:return None
        if s['expires']<time.monotonic():sessions.pop(sid.value,None);return None
        return s

# HM095_INTEGRATED_AUDIO: demo-only PBX file upload via authenticated middleware session.
def hm095_upload(s, payload):
    if not isinstance(payload,dict) or set(payload)!={'filename','base64','sha256'}:
        raise ValueError('Invalid upload payload')
    import base64 as _b64, wave as _wave, io as _io
    filename=payload['filename']
    if not holiday_writes._hm093_valid_filename(filename):  # HM095C_ORIGINAL_FILENAME
        raise ValueError('Invalid managed prompt filename')
    encoded=payload['base64']; checksum=payload['sha256']
    if not isinstance(encoded,str) or len(encoded)>12*1024*1024 or not isinstance(checksum,str):
        raise ValueError('Invalid audio data')
    try: audio=_b64.b64decode(encoded,validate=True)
    except Exception:raise ValueError('Invalid base64 audio')
    if not 0<len(audio)<=8*1024*1024 or hashlib.sha256(audio).hexdigest()!=checksum:
        raise ValueError('Audio checksum mismatch or size limit exceeded')
    try:
        with _wave.open(_io.BytesIO(audio),'rb') as wav:
            if wav.getnchannels()!=1 or wav.getframerate()!=8000 or wav.getsampwidth()!=2 or wav.getcomptype()!='NONE' or wav.getnframes()<1:
                raise ValueError('Audio must be 8 kHz mono 16-bit PCM WAV')
    except (_wave.Error,EOFError):raise ValueError('Invalid PCM WAV')
    existing={p['filename'] for p in holiday_writes.pbx_file_prompts(s)}
    if filename in existing:return {'status':'already_exists','filename':filename,'verified':True,'uploaded':False}
    boundary='HM095'+secrets.token_hex(16)
    body=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
          'Content-Type: audio/wav\r\n\r\n').encode()+audio+f'\r\n--{boundary}--\r\n'.encode()
    req=urllib.request.Request(s['base']+'/xapi/v1/customPrompts',data=body,method='POST',headers={
        'Authorization':'Bearer '+s['token'],'Content-Type':'multipart/form-data; boundary='+boundary,
        'Accept':'application/json, text/plain, */*','Ngsw-Bypass':'bypass'})
    try:
        with urllib.request.urlopen(req,timeout=50,context=ssl.create_default_context()) as res:
            if not 200<=res.status<300:raise ValueError('3CX rejected prompt upload')
            res.read(1024*1024+1)
    except urllib.error.HTTPError as exc:
        raise ValueError('3CX prompt upload returned HTTP '+str(exc.code))
    if filename not in {p['filename'] for p in holiday_writes.pbx_file_prompts(s)}:
        # Ambiguous outcome: upload may have succeeded. Never blindly retry.
        return {'status':'verification_pending','filename':filename,'verified':False,'uploaded':True,
                'message':'3CX accepted the upload, but it is not yet visible. Refresh prompts before attempting again.'}
    return {'status':'verified','filename':filename,'verified':True,'uploaded':True}

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,fmt,*args):pass
    def do_GET(self):self.handle_request()
    def do_POST(self):self.handle_request()
    def do_DELETE(self):self.handle_request()
    def connect_pbx(self,host,port,username,password,security,customer_uuid=None,customer_title=None):
        # Central and PBX Builder both use the same validated XAPI login function.
        host=pbx_transport.validate_host_name(host)
        base=f'https://{host}'+('' if port==443 else f':{port}')
        token,version=shared_connection.authenticate(base,username,password,security)
        sid=secrets.token_urlsafe(32)
        with lock:
            for k,v in list(sessions.items()):
                if v['expires']<time.monotonic():sessions.pop(k,None)
            old=get_cookie_sid(self)
            if old:sessions.pop(old,None)
            sessions[sid]={'token':token,'base':base,'host':host,
                'expires':time.monotonic()+SESSION_TTL,'version':version,
                'customerUUID':customer_uuid,'customerTitle':customer_title or 'Manual connection'}
        audit('pbx.connect','success',customer_uuid,'Session established')
        return response(self,200,{'connected':True,'host':host,'customerUUID':customer_uuid,
            'customerTitle':customer_title or 'Manual connection','sessionSecondsRemaining':SESSION_TTL,
            'version':version,'licenceCapability':'unverified',
            'roleVerification':'unverified','writeEnabled':False},
            'hm_mw_session='+sid+'; HttpOnly; SameSite=Strict; Path=/api; Max-Age=1800')

    def check_capabilities(self,s):
        # Read-only probes. An HTTP success proves endpoint accessibility, not a
        # particular administrative role, licensing entitlement or write permission.
        base=s['base']; token=s['token']
        checks={}
        group_id=None
        for name,endpoint in [('systemStatus','/xapi/v1/SystemStatus'),('departments','/xapi/v1/Groups?$top=1')]:
            try:
                data,_=http_json(base+endpoint,token=token)
                checks[name]={'state':'accessible','httpStatus':200}
                if name=='departments':
                    rows=data.get('value') if isinstance(data,dict) else None
                    if not isinstance(rows,list):
                        checks[name]={'state':'unexpected_response'}
                    elif rows and type(rows[0].get('Id')) is int: group_id=rows[0]['Id']
            except urllib.error.HTTPError as exc:
                checks[name]={'state':'denied' if exc.code in (401,403) else 'failed','httpStatus':exc.code}
            except Exception:
                checks[name]={'state':'unavailable'}
        if group_id is not None:
            try:
                data,_=http_json(base+f'/xapi/v1/Groups({group_id})?$expand=OfficeHolidays',token=token)
                checks['officeHolidays']={'state':'accessible' if isinstance(data.get('OfficeHolidays'),list) else 'unexpected_response','httpStatus':200}
            except urllib.error.HTTPError as exc:
                checks['officeHolidays']={'state':'denied' if exc.code in (401,403) else 'failed','httpStatus':exc.code}
            except Exception:
                checks['officeHolidays']={'state':'unavailable'}
        else:
            checks['officeHolidays']={'state':'not_tested','reason':'No department available for a safe sample'}
        audit('pbx.capabilities','checked',s.get('customerUUID'),'Read-only endpoint probes')
        return {'customerTitle':s.get('customerTitle'),'host':s['host'],
                'sessionSecondsRemaining':max(0,int(s['expires']-time.monotonic())),
                'authentication':'3CX Web Client user token',
                'endpoints':checks,
                'systemOwnerRole':'not_verified',
                'licenceEntitlement':'not_verified',
                'holidayWriteSupport':'not_tested',
                'promptWriteSupport':'not_tested',
                'liveWritesEnabled':False,
                'note':'Read access does not prove System Owner rights, API licensing, or write support.'}

    def handle_request(self):
        path=urllib.parse.urlsplit(self.path).path
        if path=='/health':return response(self,200,{'status':'ok','version':'0.4.1h'})
        if not API_KEY or not secrets.compare_digest(self.headers.get('X-Internal-Key',''),API_KEY):
            return response(self,403,{'error':'Internal middleware authorization failed'})
        try:
            if path=='/v1/capabilities' and self.command=='GET':
                s=get_session(self)
                return response(self,200,{'middlewareVersion':'0.3.3','customerDirectory':'available','connectionActive':bool(s),'roleVerification':'unverified','licenceCapability':'unverified','holidayWrites':False,'promptWrites':False,'sessionStorage':'memory','auditStorage':'memory'})
            if path=='/v1/customers' and self.command=='GET':
                return response(self,200,{'customers':op_customers(),'credentialsExposed':False})
            if path=='/v1/connect-customer' and self.command=='POST':
                size=int(self.headers.get('Content-Length','0'))
                if size<2 or size>MAX_BODY:raise ValueError('Invalid request length')
                req=json.loads(self.rfile.read(size))
                uuid=req.get('customerUUID','');security=req.get('securityCode','')
                if not isinstance(uuid,str) or not 1<=len(uuid)<=128 or not isinstance(security,str) or len(security)>64:raise ValueError('Invalid customer selection or MFA')
                host,port,username,password,title=op_customer_credentials(uuid)
                return self.connect_pbx(host,port,username,password,security,uuid,title)
            if path=='/v1/connect' and self.command=='POST':
                size=int(self.headers.get('Content-Length','0'))
                if size<2 or size>MAX_BODY:raise ValueError('Invalid request length')
                req=json.loads(self.rfile.read(size))
                # HM096_CONNECTION_FIXES: accept either https://fqdn[:port] or legacy bare FQDN.
                raw_url=req.get('fqdn','')
                if not isinstance(raw_url,str) or len(raw_url)>350:raise ValueError('Enter a valid HTTPS PBX URL')
                raw_url=raw_url.strip()
                if raw_url.startswith('https://'):
                    host,port=parse_pbx_url(raw_url)
                elif '://' in raw_url:
                    raise ValueError('PBX URL must use HTTPS')
                else:
                    host=clean_host(raw_url)
                    port=int(req.get('port',443))
                username=req.get('username');password=req.get('password');security=req.get('securityCode','')
                if not 1<=port<=65535 or not username or not password:raise ValueError('Host, port, username and password required')
                if not all(isinstance(x,str) for x in (username,password,security)) or max(len(username),len(password),len(security))>1024:raise ValueError('Invalid credential length')
                return self.connect_pbx(host,port,username,password,security)
            if path=='/v1/disconnect' and self.command=='POST':
                sid=get_cookie_sid(self)
                with lock:
                    old=sessions.pop(sid,None) if sid else None
                audit('pbx.disconnect','success',old.get('customerUUID') if old else None)
                return response(self,200,{'connected':False},'hm_mw_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0')
            s=get_session(self)
            if not s:return response(self,409,{'error':'No active PBX session. Reconnect to continue.','connected':False})
            if path=='/v1/holiday-review' and self.command=='POST':
                size=int(self.headers.get('Content-Length','0'))
                if size<2 or size>MAX_BODY:raise ValueError('Invalid holiday review request size')
                proposed=holiday_review_payload(json.loads(self.rfile.read(size)))
                # Verify the department exists on this PBX; never submit writes.
                d,_=http_json(s['base']+f"/xapi/v1/Groups({proposed['departmentId']})?$expand=OfficeHolidays",token=s['token'])
                if not isinstance(d,dict):raise ValueError('Unexpected department record')
                if proposed['action'] in ('edit','delete'):
                    records=d.get('OfficeHolidays')
                    if not isinstance(records,list):raise ValueError('Holiday records unavailable; review cannot proceed')
                    matching=[h for h in records if type(h.get('Id')) is int and h['Id']==proposed['holidayId']]
                    if len(matching)!=1:raise ValueError('Holiday no longer matches the current PBX record; refresh departments')
                if proposed.get('action') != 'delete':
                    holiday_writes.validate_pbx_prompt(s, proposed.get('prompt', ''))
                # Review log is durable but NOT a record of an applied PBX change.
                persistent_audit('holiday.review',s,proposed)
                return response(self,200,{'validated':True,'applied':False,'preview':proposed,'message':'Validated and audited; no PBX change was made.'})
            if path=='/v1/prompt-upload' and self.command=='POST':
                if not holiday_writes.enabled() or not DEMO_WRITE_KEY:
                    return response(self,403,{'error':'Demo PBX uploads are disabled'})
                supplied=self.headers.get('X-HM-Demo-Write-Key','')
                if (self.headers.get('X-HM-Write-Intent')!='confirmed' or
                    len(supplied)!=len(DEMO_WRITE_KEY) or
                    not secrets.compare_digest(supplied,DEMO_WRITE_KEY)):
                    return response(self,403,{'error':'Demo upload authorisation failed'})
                if (s.get('customerUUID'),s.get('host'),s.get('base')) != (
                     holiday_writes.configured_customer_uuid(),holiday_writes.configured_host(),
                     'https://'+holiday_writes.configured_host()):
                    return response(self,403,{'error':'Demo customer connection required'})
                size=int(self.headers.get('Content-Length','0'))
                if not 2<=size<=12*1024*1024:raise ValueError('Audio upload exceeds permitted request size')
                doc=json.loads(self.rfile.read(size))
                result=hm095_upload(s,doc)
                audit('pbx.prompt-upload',result['status'],s.get('customerUUID'),result['filename'])
                return response(self,200,result)
            if path in ('/v1/holiday-write-prepare','/v1/holiday-write-commit') and self.command=='POST':
                if not holiday_writes.enabled():
                    return response(self,403,{'error':'Holiday writes are disabled'})
                # Require explicit non-simple request header for internal write operations.
                if self.headers.get('X-HM-Write-Intent')!='confirmed':
                    return response(self,403,{'error':'Write intent header required'})
                # Internal application key is NOT authorization to change a PBX.
                # Require a second high-entropy server-held credential, bound strictly
                # to the demo customer. Never accept operator identity from request JSON.
                supplied=self.headers.get('X-HM-Demo-Write-Key','')
                if (len(DEMO_WRITE_KEY)<32 or len(supplied)!=len(DEMO_WRITE_KEY)
                        or not secrets.compare_digest(supplied,DEMO_WRITE_KEY)):
                    return response(self,403,{'error':'Demo write authorisation failed'})
                if (s.get('customerUUID'),s.get('host'),s.get('base')) != (
                        holiday_writes.configured_customer_uuid(),holiday_writes.configured_host(),
                        'https://'+holiday_writes.configured_host()):
                    return response(self,403,{'error':'Demo customer connection required'})
                # Static audit identity means a shared operator, NOT staff attribution.
                write_session={**s,'verifiedOperator':{
                    'provider':'local-demo','subject':'local-demo-write-gate',
                    'holidayWriteCustomerUUIDs':([holiday_writes.configured_customer_uuid()]
                        if holiday_writes.configured_customer_uuid() else [])}}
                size=int(self.headers.get('Content-Length','0'))
                if size<2 or size>holiday_writes.MAX_BODY:raise ValueError('Invalid write request size')
                proposal=json.loads(self.rfile.read(size))
                sid=get_cookie_sid(self)
                try:
                    if path.endswith('-prepare'):
                        result=holiday_writes.prepare(write_session,proposal,holiday_review_payload,AUDIT_DB,sid)
                    else:
                        result=holiday_writes.commit(write_session,proposal,AUDIT_DB,sid)
                except holiday_writes.HolidayWriteError as exc:
                    return response(self,exc.code,{'error':exc.message})
                return response(self,200,result)
            if self.command!='GET':return response(self,405,{'error':'Live PBX writes are disabled'})
            if path=='/v1/pbx-capabilities':
                return response(self,200,self.check_capabilities(s))
            if path=='/v1/audit':
                with lock:events=list(audit_events)[:100]
                return response(self,200,{'events':events,'retention':'memory-only; cleared on restart'})
            if path=='/v1/status':
                try:
                    status,headers=http_json(s['base']+'/xapi/v1/SystemStatus',token=s['token'])
                except urllib.error.HTTPError as exc:
                    if exc.code in (401,403):
                        with lock:sessions.pop(get_cookie_sid(self),None)
                        audit('pbx.session','expired',s.get('customerUUID'),'SystemStatus HTTP '+str(exc.code))
                        return response(self,409,{'connected':False,'error':'PBX session rejected. Reconnect to continue.'},'hm_mw_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0')
                    raise
                return response(self,200,{'connected':True,'host':s['host'],'customerUUID':s.get('customerUUID'),'customerTitle':s.get('customerTitle'),'sessionSecondsRemaining':max(0,int(s['expires']-time.monotonic())),'version':headers.get('X-3CX-Version',s['version']),'licenceCapability':'unverified','roleVerification':'unverified','writeEnabled':False})
            if path=='/v1/holiday-prompts':
                prompts=holiday_writes.pbx_file_prompts(s)
                return response(self,200,{'prompts':prompts,'readOnly':True})
            if path=='/v1/departments':
                entries=[]
                for skip in range(0,10000,100):
                    # Fixed endpoint and numeric pagination prevent arbitrary proxying.
                    result,_=http_json(s['base']+f'/xapi/v1/Groups?$top=100&$skip={skip}',token=s['token'])
                    rows=result.get('value')
                    if not isinstance(rows,list):raise ValueError('Unexpected XAPI Groups response')
                    entries.extend({'id':d.get('Id'),'name':d.get('Name'),'number':d.get('Number'),'holidayRoute':d.get('HolidaysRoute'),'holidays':[],'holidayReadError':None} for d in rows)
                    if len(rows)<100:break
                # 3CX office holiday schedule is a navigation collection, not HolidaysRoute.
                # Isolate lookup failures so the department list remains usable.
                for d in entries:
                    group_id=d.get('id')
                    if not isinstance(group_id,int) or isinstance(group_id,bool):
                        d['holidayReadError']='Invalid department identifier'
                        continue
                    try:
                        expanded,_=http_json(s['base']+f'/xapi/v1/Groups({group_id})?$expand=OfficeHolidays',token=s['token'])
                        holidays=expanded.get('OfficeHolidays')
                        if isinstance(holidays,list):
                            d['holidays']=holidays
                        else:
                            d['holidayReadError']='OfficeHolidays was not included in the response'
                    except urllib.error.HTTPError as exc:
                        d['holidayReadError']=f'PBX returned HTTP {exc.code}'
                    except (ValueError,TypeError,KeyError):
                        d['holidayReadError']='Unexpected holiday response'
                return response(self,200,{'departments':entries,'readOnly':True,'writeEnabled':False})
            return response(self,404,{'error':'Unknown middleware endpoint'})
        except holiday_writes.HolidayWriteError as e:
            return response(self,e.code,{'error':e.message})
        except urllib.error.HTTPError as e:
            return response(self,502,{'error':f'PBX request failed (HTTP {e.code})'})
        except (ValueError,TypeError,KeyError) as e:return response(self,400,{'error':str(e)})
        except Exception as e:
            print('Middleware error:',type(e).__name__,flush=True)
            return response(self,502,{'error':'PBX connection failed. Verify DNS, port, TLS and credentials.'})

if __name__=='__main__':
    if not API_KEY:raise SystemExit('INTERNAL_API_KEY required')
    http.server.ThreadingHTTPServer(('0.0.0.0',PORT),Handler).serve_forever()
