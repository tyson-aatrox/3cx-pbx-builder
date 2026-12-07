"""Private-only PBX Builder live middleware, adapted from Holiday Manager manual auth.
Only the Node web gateway can reach this service. No 1Password integration.
"""
import hashlib
import http.server
import json
import os
import re
import secrets
import threading
import time
import urllib.error
from http.cookies import SimpleCookie
from pathlib import Path

import manual_auth
import pbx_transport
import user_operations
import shared_connection
import department_operations
import call_flow_discovery
import trunk_discovery

PORT = int(os.getenv('PORT', '4217'))
INTERNAL_FILE = os.getenv('INTERNAL_KEY_FILE', '/run/secrets/internal_key')
INTERNAL_KEY = Path(INTERNAL_FILE).read_text().strip() if Path(INTERNAL_FILE).exists() else ''
if len(INTERNAL_KEY) < 40:
    raise SystemExit('Internal server key must be at least 40 characters')
LOCK = threading.RLock()
CONNECTED = {}  # keyed by application-session cookie digest, never by username alone
PLANS = {}
SESSION_SECONDS = 1800
AUDIT_FILE = Path(os.getenv('DATA_DIR', '/data')) / 'pbx_write_audit.jsonl'


def audit(event, session, outcome, count=0):
    # Fixed metadata only, never arbitrary user-provided names, email, passwords or tokens.
    record = {'at':int(time.time()),'event':event,'actor':session.get('actor') if session else None,
              'pbx':session.get('host') if session else None,'count':count,'outcome':outcome}
    with LOCK:
        with AUDIT_FILE.open('a', encoding='utf-8') as f:
            f.write(json.dumps(record,separators=(',',':'))+'\n')


def cookie_key(handler):
    cookie = SimpleCookie()
    try: cookie.load(handler.headers.get('Cookie',''))
    except Exception: return None
    item = cookie.get(manual_auth.COOKIE)
    if not item or len(item.value)>256:return None
    return hashlib.sha256(item.value.encode('utf-8')).hexdigest()


def xapi_session(key, operator):
    with LOCK:
        session = CONNECTED.get(key)
        if session and session['actor']==operator['id'] and session['expires']>time.monotonic():
            return session
        CONNECTED.pop(key,None)
    return None




def pilot_user_numbers():
    raw=os.getenv('PBX_PILOT_USER_WRITE_NUMBERS','')
    values=raw.split(',')
    if not raw or len(values)>25 or len(set(values))!=len(values) or any(not re.fullmatch(r'[1-9][0-9]{1,4}',v) for v in values):
        return set()
    return set(values)


def pilot_write_window_open():
    """Extra pilot-only gate: an exact demo host and one nominated test extension."""
    target = os.getenv('PILOT_TEST_EXTENSION_NUMBER', '')
    return bool(
        os.getenv('PILOT_WRITES_UNLOCKED', '0') == '1'
        and os.getenv('PBX_LIVE_WRITE_ENABLED', '0') == '1'
        and user_operations.pilot_target_host() is not None
        and (pilot_user_numbers() or (not os.getenv('PBX_PILOT_USER_WRITE_NUMBERS') and isinstance(target,str) and re.fullmatch(r'[0-9]{2,5}',target)))
    )


def allow_write(session):
    target = user_operations.pilot_target_host()
    return bool(target and pilot_write_window_open() and session
                and session.get('host') == target
                and session.get('base') == 'https://' + target)


def pilot_plan_allowed(session, plan):
    """Permit exact allowlisted demo user edits; phone fields require explicit opt-in."""
    if not allow_write(session) or not isinstance(plan, dict):
        return False
    allowed=pilot_user_numbers()
    if plan.get('action') == 'bulk-department':
        before=plan.get('before')
        if (os.getenv('PBX_BULK_DEPARTMENT_WRITE_ENABLED') != '1'
            or user_operations.pilot_target_host() != 'crouchlab.3cx.com.au'
            or not allowed or not isinstance(before,list)
            or not 1<=len(before)<=25 or plan.get('count')!=len(before)
            or type(plan.get('GroupId')) is not int or plan['GroupId']<=0
            or plan.get('targetName') not in ('DEFAULT','Lab Sales','Lab Support','Lab Operations')):
            return False
        ids=[]
        for row in before:
            if not isinstance(row,dict): return False
            user=row.get('user')
            membership=row.get('membership')
            if (not isinstance(user,dict) or user.get('Number') not in allowed
                or type(user.get('Id')) is not int or not isinstance(membership,dict)
                or membership.get('RoleName')!='users'):
                return False
            ids.append(user['Id'])
        return len(set(ids))==len(ids) and plan.get('ids')==ids
    if os.getenv('PBX_PILOT_USER_WRITE_NUMBERS'):
        if not allowed or plan.get('action') not in ('edit-extensions','bulk-update'):
            return False
        before=plan.get('before')
        if not isinstance(before,list) or not 1<=len(before)<=25 or plan.get('count')!=len(before):
            return False
        if any(not isinstance(u,dict) or u.get('Number') not in allowed or type(u.get('Id')) is not int for u in before):
            return False
        ids=[u['Id'] for u in before]
        if len(set(ids))!=len(ids):return False
        try:
            if plan['action']=='bulk-update':
                return plan.get('ids')==ids and bool(user_operations._clean_changes(plan.get('changes'),allow_phone_preview=user_operations.phone_write_enabled()))
            edits=plan.get('edits')
            return (isinstance(edits,list) and len(edits)==len(ids) and
                    all(isinstance(e,dict) and e.get('Id')==uid and bool(user_operations._clean_changes(e.get('changes'),allow_phone_preview=user_operations.phone_write_enabled())) for e,uid in zip(edits,ids)))
        except user_operations.Problem:
            return False
    if plan.get('action') != 'edit-extensions'  or plan.get('count') != 1:
        return False
    edits, before = plan.get('edits'), plan.get('before')
    if not isinstance(edits, list) or len(edits) != 1 or not isinstance(before, list) or len(before) != 1:
        return False
    edit, old = edits[0], before[0]
    return bool(isinstance(edit, dict) and isinstance(old, dict)
                and edit.get('Id') == old.get('Id')
                and isinstance(edit.get('changes'), dict)
                and set(edit['changes']) == {'LastName'}
                and old.get('Number') == os.getenv('PILOT_TEST_EXTENSION_NUMBER'))


def allow_department_write(session):
    # Pilot write validation is limited to a single name change.
    # Department, holiday and other write operations remain completely blocked.
    return False


def pbx_json(session, endpoint):
    headers={'Accept':'application/json','Ngsw-Bypass':'bypass','Authorization':'Bearer '+session['token']}
    code,raw,h=pbx_transport.request_bytes(session['base']+endpoint,headers=headers,
              timeout=15,max_bytes=4_000_000)
    return json.loads(raw),h


class Handler(http.server.BaseHTTPRequestHandler):
    server_version='PBXBuilderLive/0.1'

    def log_message(self,*args):
        pass

    def reply(self,status,obj):
        raw=json.dumps(obj,ensure_ascii=True,separators=(',',':')).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Content-Length',str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def json_body(self):
        try: size=int(self.headers.get('Content-Length','0'))
        except (TypeError,ValueError): raise user_operations.Problem(400,'Invalid request body')
        if size<2 or size>24_000: raise user_operations.Problem(400,'Request size invalid')
        doc=json.loads(self.rfile.read(size))
        if not isinstance(doc,dict): raise user_operations.Problem(400,'Expected a JSON object')
        return doc

    def do_GET(self): self.dispatch()
    def do_POST(self): self.dispatch()

    def dispatch(self):
        if not secrets.compare_digest(self.headers.get('X-PBX-Internal-Key',''), INTERNAL_KEY):
            return self.reply(403,{'error':'Internal access required'})
        if manual_auth.handle(self):
            return
        operator=getattr(self,'manual_user',None)
        if not operator or operator.get('role')!='admin':
            return self.reply(403,{'error':'Local administrator required'})
        key=cookie_key(self)
        if not key:return self.reply(401,{'error':'Login required'})
        path=self.path.split('?',1)[0]
        try:
            if path=='/api/live/connect' and self.command=='POST':
                doc=self.json_body()
                if set(doc)!={'url','username','password','securityCode'}:
                    raise user_operations.Problem(400,'Connection URL, user, password and optional security code required')
                host,port=pbx_transport.parse_base_url(doc['url'])
                for name in ('username','password','securityCode'):
                    if not isinstance(doc[name],str) or len(doc[name])>512:
                        raise user_operations.Problem(400,'Invalid connection credentials')
                base='https://'+host+((':'+str(port)) if port!=443 else '')
                token,version=shared_connection.authenticate(base,doc['username'],doc['password'],doc['securityCode'])
                session={'actor':operator['id'],'token':token,'base':base,'host':host,
                         'expires':time.monotonic()+SESSION_SECONDS,'version':version}
                with LOCK:
                    CONNECTED[key]=session
                    for p,entry in list(PLANS.items()):
                        if entry['key']==key:PLANS.pop(p,None)
                audit('pbx.connect',session,'success')
                return self.reply(200,{'connected':True,'host':host,'version':session['version'],
                    'writeEnabled':allow_write(session),'roleVerification':'unverified','sessionSecondsRemaining':SESSION_SECONDS})

            if path=='/api/live/disconnect' and self.command=='POST':
                with LOCK:
                    old=CONNECTED.pop(key,None)
                    for p,entry in list(PLANS.items()):
                        if entry['key']==key:PLANS.pop(p,None)
                if old:audit('pbx.disconnect',old,'success')
                return self.reply(200,{'connected':False})

            session=xapi_session(key,operator)
            if path=='/api/live/status' and self.command=='GET':
                if not session:return self.reply(200,{'connected':False,'writeEnabled':False})
                # Probe the authenticated PBX rather than claiming XAPI access based on cached login.
                try: pbx_json(session,'/xapi/v1/SystemStatus')
                except urllib.error.HTTPError as ex:
                    if ex.code in (401,403):
                        with LOCK:CONNECTED.pop(key,None)
                        return self.reply(401,{'connected':False,'error':'3CX session rejected; reconnect'})
                    raise
                return self.reply(200,{'connected':True,'host':session['host'],'version':session['version'],
                     'roleVerification':'unverified','writeEnabled':allow_write(session),
                     'sessionSecondsRemaining':max(0,int(session['expires']-time.monotonic()))})
            if not session:
                return self.reply(409,{'error':'Connect to 3CX first','connected':False})

            if path=='/api/live/caller-ids' and self.command=='GET':
                # Dedicated projection; never affects PBX Builder user records.
                results=[]
                for skip in range(0,10000,100):
                    path_users=('/xapi/v1/Users?$top=100&$skip='+str(skip)+
                                '&$select=Id,Number,FirstName,LastName,EmailAddress,OutboundCallerID')
                    _, data=user_operations._json(session,path_users)
                    rows=data.get('value')
                    if not isinstance(rows,list):
                        raise user_operations.Problem(502,'Unexpected 3CX caller ID response')
                    for user in rows:
                        if not isinstance(user,dict) or 'OutboundCallerID' not in user:
                            raise user_operations.Problem(502,'Caller ID field missing from 3CX response')
                        results.append({field:user.get(field) for field in
                            ('Id','Number','FirstName','LastName','EmailAddress','OutboundCallerID')})
                    if len(rows)<100:break
                else:
                    raise user_operations.Problem(409,'Too many users to list safely')
                return self.reply(200,{'users':results,'readOnly':True})
            if path=='/api/live/caller-id/write-status' and self.command=='GET':
                import caller_id_operations as cid
                return self.reply(200,{'writeEnabled':cid.write_allowed(session),
                    'mode':cid._mode(),'maxBatch':25,'host':session['host']})
            if path=='/api/live/caller-id/prepare' and self.command=='POST':
                import caller_id_operations as cid
                plan=cid.prepare(session,self.json_body())
                approval=cid.issue(key,operator['id'],session['base'],plan)
                audit('caller-id.prepare',session,'prepared',plan['count'])
                return self.reply(200,{'approval':approval,'preview':plan['preview'],
                    'count':plan['count'],'host':session['host'],
                    'expiresSeconds':cid.APPROVAL_TTL,
                    'writeEnabled':cid.write_allowed(session,plan)})
            if path=='/api/live/caller-id/commit' and self.command=='POST':
                import caller_id_operations as cid
                if self.headers.get('X-PBX-Write-Intent') != 'confirmed':
                    return self.reply(403,{'error':'Explicit write confirmation required'})
                doc=self.json_body()
                if not isinstance(doc,dict) or set(doc)!={'approval'}:
                    return self.reply(400,{'error':'Approval token required'})
                plan=cid.consume(doc['approval'],key,operator['id'],session['base'])
                if not cid.write_allowed(session,plan):
                    return self.reply(403,{'error':'Caller ID writes disabled for this PBX or batch'})
                try:
                    result=cid.commit(session,plan)
                except Exception:
                    audit('caller-id.commit',session,'blocked_or_uncertain',plan['count'])
                    raise
                audit('caller-id.commit',session,
                    'complete' if result['complete'] else 'partial_or_uncertain',result['requested'])
                return self.reply(200,result)
            if path=='/api/live/sip-trunk-template' and self.command=='GET':
                from urllib.parse import parse_qs, urlsplit
                params=parse_qs(urlsplit(self.path).query,keep_blank_values=True)
                if set(params)!={'template'} or len(params['template'])!=1:
                    raise user_operations.Problem(400,'One provider template required')
                return self.reply(200,trunk_discovery.template_defaults(session,params['template'][0]))
            if path=='/api/live/sip-trunks' and self.command=='GET':
                return self.reply(200,trunk_discovery.discover(session))
            if path=='/api/live/call-flows' and self.command=='GET':
                return self.reply(200,call_flow_discovery.discover(session))
            if path=='/api/live/users' and self.command=='GET':
                return self.reply(200,{'users':user_operations.all_users(session, include_groups=True)})
            if path=='/api/live/numbering' and self.command=='GET':
                numbering=user_operations.numbering_info(session)
                return self.reply(200,{**numbering,'systemWideAvailabilityVerified':False,'creationWritesEnabled':False})
            if path=='/api/live/department/prepare' and self.command=='POST':
                plan=department_operations.prepare(session,self.json_body())
                approval=secrets.token_urlsafe(32)
                with LOCK:
                    PLANS[approval]={'key':key,'actor':operator['id'],'base':session['base'],
                        'expires':time.monotonic()+user_operations.TTL,'departmentPlan':plan}
                audit('department.prepare',session,'prepared',1)
                return self.reply(200,{'approval':approval,'before':plan['before'],'proposed':plan['proposed'],
                    'host':session['host'],'expiresSeconds':user_operations.TTL,'writeEnabled':True})
            if path=='/api/live/department/commit' and self.command=='POST':
                department_operations.require_scope(session)
                if self.headers.get('X-PBX-Write-Intent')!='confirmed':
                    return self.reply(403,{'error':'Explicit write confirmation required'})
                doc=self.json_body()
                if not isinstance(doc,dict) or set(doc)!={'approval'} or not isinstance(doc['approval'],str):
                    raise user_operations.Problem(400,'Approval token required')
                with LOCK: entry=PLANS.pop(doc['approval'],None)
                if not entry or 'departmentPlan' not in entry or entry['key']!=key or entry['actor']!=operator['id'] or entry['base']!=session['base'] or entry['expires']<time.monotonic():
                    return self.reply(409,{'error':'Review expired or PBX changed; prepare again'})
                try: result=department_operations.commit(session,entry['departmentPlan'])
                except Exception:
                    audit('department.commit',session,'blocked_or_uncertain',1)
                    raise
                audit('department.commit',session,'complete' if result['complete'] else 'partial_or_uncertain',1)
                return self.reply(200,result)
            if path=='/api/live/department-configurations' and self.command=='GET':
                return self.reply(200,{'groups':user_operations.department_configurations(session),**user_operations.department_timezone_context(session),'departmentConfigWritesEnabled':department_operations.enabled(session)})
            if path=='/api/live/groups' and self.command=='GET':
                return self.reply(200,{'groups':user_operations.all_groups(session)})
            if path=='/api/live/prepare' and self.command=='POST':
                plan=user_operations.prepare(session,self.json_body())
                approval=secrets.token_urlsafe(32)
                with LOCK:
                    PLANS[approval]={'key':key,'actor':operator['id'],'base':session['base'],
                                     'expires':time.monotonic()+user_operations.TTL,'plan':plan}
                audit('extension.prepare',session,'prepared',plan['count'])
                return self.reply(200,{'approval':approval,'preview':plan['preview'],
                    'action':plan['action'],'count':plan['count'],'host':session['host'],
                    'expiresSeconds':user_operations.TTL,'writeEnabled':pilot_plan_allowed(session,plan),
                    **({'numbering':plan['numbering']} if plan['action']=='create' else {})})
            if path=='/api/live/commit' and self.command=='POST':
                if not allow_write(session):
                    return self.reply(403,{'error':'Writes disabled or PBX is not on the test allowlist'})
                if self.headers.get('X-PBX-Write-Intent')!='confirmed':
                    return self.reply(403,{'error':'Explicit write confirmation required'})
                doc=self.json_body()
                if set(doc)!={'approval'} or not isinstance(doc.get('approval'),str):
                    raise user_operations.Problem(400,'Approval token required')
                with LOCK: planned=PLANS.pop(doc['approval'],None) # consumed BEFORE any write
                if not planned or 'plan' not in planned or planned['key']!=key or planned['actor']!=operator['id'] or planned['base']!=session['base'] or planned['expires']<time.monotonic():
                    return self.reply(409,{'error':'Review expired or PBX changed; prepare again'})
                if not pilot_plan_allowed(session, planned['plan']):
                    return self.reply(403,{'error':'Operation not permitted by the demo pilot write policy'})
                try:
                    result=user_operations.commit(session,planned['plan'])
                except Exception:
                    audit('extension.commit',session,'blocked_or_uncertain',planned['plan']['count'])
                    raise
                audit('extension.commit',session,'complete' if result['complete'] else 'partial_or_uncertain',result['requested'])
                return self.reply(200,result)
            return self.reply(404,{'error':'Unknown endpoint'})
        except user_operations.Problem as ex:
            return self.reply(ex.status,{'error':str(ex)})
        except pbx_transport.PBXDestinationError as ex:
            return self.reply(400,{'error':str(ex)})
        except urllib.error.HTTPError as ex:
            return self.reply(502,{'error':f'3CX returned HTTP {ex.code}. Verify credentials, XAPI access and PBX capabilities.'})
        except (json.JSONDecodeError,TypeError,ValueError,KeyError):
            return self.reply(400,{'error':'Invalid request or unexpected PBX response'})
        except Exception as ex:
            print('Live middleware error type:',type(ex).__name__,flush=True)
            return self.reply(502,{'error':'3CX request failed; check DNS, TLS, role and API availability'})


if __name__=='__main__':
    manual_auth.init()
    http.server.ThreadingHTTPServer(('0.0.0.0',PORT),Handler).serve_forever()
