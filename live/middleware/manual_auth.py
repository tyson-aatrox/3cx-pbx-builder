"""Local accounts for the isolated Manual PBX Builder edition.
No external identity service or browser-stored PBX credentials.
"""
import base64
import datetime
import hashlib
import hmac
import html
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from http.cookies import SimpleCookie
from urllib.parse import urlsplit

DATA = Path(os.environ.get('DATA_DIR', '/data'))
AUTH_DB = DATA / 'pbx_builder_users.sqlite3'
SESSION_SECONDS = 1800
COOKIE = 'pbx_builder_manual_session'

def connection():
    DATA.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(AUTH_DB, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA busy_timeout=10000')
    return db

def init():
    with connection() as db:
        db.executescript('''
          CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL, salt TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin','standard')),
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id)
          );
          CREATE TABLE IF NOT EXISTS login_limits (
            name TEXT PRIMARY KEY, attempts INTEGER NOT NULL,
            locked_until INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS auth_audit (
            id INTEGER PRIMARY KEY, timestamp TEXT NOT NULL,
            user_id INTEGER, event TEXT NOT NULL, outcome TEXT NOT NULL
          );
        ''')

def _digest(pw,salt):
    return hashlib.scrypt(pw.encode('utf8'),salt=bytes.fromhex(salt),n=2**15,r=8,p=1,dklen=32,maxmem=128*1024*1024).hex()

def _name(name):
    if not isinstance(name,str) or not re.fullmatch(r'[a-zA-Z0-9._-]{3,64}',name):
        raise ValueError('Username must be 3–64 letters, digits, dots, underscores or hyphens')
    return name.lower()

def _password(pw):
    if not isinstance(pw,str) or len(pw)<14 or len(pw)>256:
        raise ValueError('Password must be 14–256 characters')

def create_user(username,password,role='standard'):
    init(); name=_name(username);_password(password)
    if role not in ('admin','standard'):raise ValueError('Invalid role')
    salt=secrets.token_hex(16)
    with connection() as db:
        db.execute('INSERT INTO users(username,password_hash,salt,role,created_at) VALUES(?,?,?,?,?)',
                   (name,_digest(password,salt),salt,role,datetime.datetime.now(datetime.timezone.utc).isoformat()))

def _audit(db,userid,event,outcome):
    db.execute('INSERT INTO auth_audit(timestamp,user_id,event,outcome) VALUES(?,?,?,?)',
               (datetime.datetime.now(datetime.timezone.utc).isoformat(),userid,event,outcome))

def _token_hash(raw):return hashlib.sha256(raw.encode('ascii')).hexdigest()

def login(username,password,ip):
    init()
    try:name=_name(username)
    except ValueError:name='invalid'
    key=hashlib.sha256((name+'|'+ip).encode()).hexdigest()
    now=int(time.time())
    with connection() as db:
        limit=db.execute('SELECT * FROM login_limits WHERE name=?',(key,)).fetchone()
        if limit and limit['locked_until']>now:
            return None,'Too many attempts. Try again later.'
        user=db.execute('SELECT * FROM users WHERE username=?',(name,)).fetchone()
        salt=user['salt'] if user else '00'*16
        matched=hmac.compare_digest(_digest(password if isinstance(password,str) and len(password)<4096 else '',salt),
                                    user['password_hash'] if user else '00'*32)
        if not user or not user['active'] or not matched:
            attempts=(limit['attempts'] if limit and limit['locked_until']>now-900 else 0)+1
            locked_until=now+900 if attempts>=5 else now
            db.execute('INSERT OR REPLACE INTO login_limits(name,attempts,locked_until) VALUES(?,?,?)',
                       (key,attempts,locked_until))
            _audit(db,user['id'] if user else None,'login','denied')
            return None,'Incorrect username or password'
        db.execute('DELETE FROM login_limits WHERE name=?',(key,))
        raw=secrets.token_urlsafe(48)
        db.execute('DELETE FROM sessions WHERE user_id=?',(user['id'],))
        db.execute('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',
                   (_token_hash(raw),user['id'],now+SESSION_SECONDS))
        _audit(db,user['id'],'login','accepted')
        return raw,None

def current(handler):
    cookie=SimpleCookie()
    try:cookie.load(handler.headers.get('Cookie',''))
    except Exception:return None
    item=cookie.get(COOKIE)
    if not item:return None
    token=item.value
    if len(token)>256:return None
    now=int(time.time())
    with connection() as db:
        row=db.execute('SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1',(_token_hash(token),now)).fetchone()
        if row:
            db.execute('UPDATE sessions SET expires_at=? WHERE token_hash=?',(now+SESSION_SECONDS,_token_hash(token)))
        return dict(row) if row else None

def revoke(handler):
    cookie=SimpleCookie()
    try:cookie.load(handler.headers.get('Cookie',''))
    except Exception:return
    item=cookie.get(COOKIE)
    if item:
        with connection() as db:db.execute('DELETE FROM sessions WHERE token_hash=?',(_token_hash(item.value),))

def cookie(raw,clear=False):
    secure='; Secure' if os.environ.get('COOKIE_SECURE','1')=='1' else ''
    return f'{COOKIE}={raw}; Path=/; HttpOnly; SameSite=Strict; Max-Age={0 if clear else SESSION_SECONDS}{secure}'

def send(handler,status,doc,cookie_value=None):
    data=json.dumps(doc).encode()
    handler.send_response(status)
    handler.send_header('Content-Type','application/json; charset=utf-8')
    handler.send_header('Cache-Control','no-store')
    handler.send_header('X-Content-Type-Options','nosniff')
    handler.send_header('Content-Length',str(len(data)))
    if cookie_value:handler.send_header('Set-Cookie',cookie_value)
    handler.end_headers();handler.wfile.write(data)

def valid_origin(handler):
    origin=handler.headers.get('Origin','')
    host=(handler.headers.get('X-Forwarded-Host') or handler.headers.get('Host') or '').lower()
    # An Origin is required for all browser mutations, including login.
    return bool(origin and urlsplit(origin).netloc.lower()==host and urlsplit(origin).scheme in ('http','https'))

def handle(handler):
    path=urlsplit(handler.path).path
    if path=='/health' and handler.command=='GET':
        return False
    if path=='/login' and handler.command=='GET':
        body=LOGIN_HTML.encode('utf8')
        handler.send_response(200)
        handler.send_header('Content-Type','text/html; charset=utf-8')
        handler.send_header('Cache-Control','no-store')
        handler.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
        handler.send_header('X-Frame-Options','DENY')
        handler.send_header('Content-Length',str(len(body)))
        handler.end_headers();handler.wfile.write(body)
        return True
    if path=='/auth/login' and handler.command=='POST':
        if not valid_origin(handler):send(handler,403,{'error':'Origin check failed'});return True
        try:
            length=int(handler.headers.get('Content-Length','0'))
            if not 0<length<=8192:raise ValueError()
            body=json.loads(handler.rfile.read(length))
            if not isinstance(body,dict) or set(body)!={'username','password'}:raise ValueError()
            raw,error=login(body['username'],body['password'],handler.client_address[0])
        except (ValueError,KeyError,TypeError,UnicodeError):send(handler,400,{'error':'Invalid login request'});return True
        if error:send(handler,401,{'error':error});return True
        send(handler,200,{'ok':True},cookie(raw));return True
    user=current(handler)
    if path=='/auth/me' and handler.command=='GET':
        send(handler,200 if user else 401,{'user':user} if user else {'error':'Login required'});return True
    if path=='/auth/logout' and handler.command=='POST':
        if not user or not valid_origin(handler):send(handler,403,{'error':'Access denied'});return True
        revoke(handler);send(handler,200,{'ok':True},cookie('',True));return True
    if path=='/auth/users':
        if not user or user['role']!='admin':send(handler,403,{'error':'Administrator required'});return True
        if handler.command=='GET':
            with connection() as db:rows=[dict(x) for x in db.execute('SELECT id,username,role,active,created_at FROM users ORDER BY username')]
            send(handler,200,{'users':rows});return True
        if handler.command=='POST':
            if not valid_origin(handler):send(handler,403,{'error':'Origin check failed'});return True
            try:
                length=int(handler.headers.get('Content-Length','0'))
                if not 0<length<=8192:raise ValueError('Invalid request length')
                doc=json.loads(handler.rfile.read(length))
                if set(doc)!={'username','password','role'}:raise ValueError('Unexpected fields')
                create_user(doc['username'],doc['password'],doc['role'])
            except (ValueError,KeyError,TypeError,sqlite3.IntegrityError) as ex:send(handler,400,{'error':str(ex)});return True
            send(handler,201,{'created':True});return True

    # Administrator user management. These checks are server-side; the UI is not a security boundary.
    if path == '/admin/users' and handler.command == 'GET':
        if not user or user['role'] != 'admin':
            send(handler,403,{'error':'Administrator required'});return True
        body=ADMIN_HTML.encode('utf8')
        handler.send_response(200)
        handler.send_header('Content-Type','text/html; charset=utf-8')
        handler.send_header('Cache-Control','no-store')
        handler.send_header('X-Content-Type-Options','nosniff')
        handler.send_header('X-Frame-Options','DENY')
        handler.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
        handler.send_header('Content-Length',str(len(body)))
        handler.end_headers();handler.wfile.write(body)
        return True
    if path.startswith('/auth/users/'):
        if not user or user['role'] != 'admin':
            send(handler,403,{'error':'Administrator required'});return True
        if handler.command != 'POST':
            send(handler,405,{'error':'Method not allowed'});return True
        if not valid_origin(handler):
            send(handler,403,{'error':'Origin check failed'});return True
        m=re.fullmatch(r'/auth/users/([1-9][0-9]*)/(role|status|password)',path)
        if not m:
            send(handler,404,{'error':'Unknown user operation'});return True
        target_id=int(m.group(1));operation=m.group(2)
        try:
            size=int(handler.headers.get('Content-Length','0'))
            if not 0<size<=8192:raise ValueError('Invalid request size')
            doc=json.loads(handler.rfile.read(size))
            expected={'role':{'role'},'status':{'active'},'password':{'password'}}[operation]
            if not isinstance(doc,dict) or set(doc)!=expected:raise ValueError('Invalid request fields')
            if operation=='role' and doc['role'] not in ('admin','standard'):raise ValueError('Invalid role')
            if operation=='status' and type(doc['active']) is not bool:raise ValueError('Active must be a boolean')
            if operation=='password':_password(doc['password'])
        except (ValueError,TypeError,UnicodeError) as ex:
            send(handler,400,{'error':str(ex) or 'Invalid request'});return True
        with connection() as db:
            db.execute('BEGIN IMMEDIATE')
            actor=db.execute('SELECT role,active FROM users WHERE id=?',(user['id'],)).fetchone()
            target=db.execute('SELECT id,username,role,active FROM users WHERE id=?',(target_id,)).fetchone()
            if not actor or actor['role']!='admin' or not actor['active']:
                send(handler,403,{'error':'Administrator required'});return True
            if not target:
                send(handler,404,{'error':'User not found'});return True
            if target_id==user['id'] and ((operation=='role' and doc['role']!='admin') or (operation=='status' and not doc['active'])):
                send(handler,409,{'error':'Cannot disable or demote your own administrator account'});return True
            if target['role']=='admin' and target['active'] and ((operation=='role' and doc['role']!='admin') or (operation=='status' and not doc['active'])):
                count=db.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1").fetchone()[0]
                if count<=1:
                    send(handler,409,{'error':'Cannot remove the last active administrator'});return True
            if operation=='role':
                db.execute('UPDATE users SET role=? WHERE id=?',(doc['role'],target_id))
            elif operation=='status':
                db.execute('UPDATE users SET active=? WHERE id=?',(int(doc['active']),target_id))
            else:
                salt=secrets.token_hex(16)
                db.execute('UPDATE users SET salt=?,password_hash=? WHERE id=?',(_digest(doc['password'],salt),salt,target_id))
            # Any account modification invalidates existing sessions, including password resets.
            db.execute('DELETE FROM sessions WHERE user_id=?',(target_id,))
            _audit(db,user['id'],'admin.user.'+operation+':'+str(target_id),'accepted')
        send(handler,200,{'ok':True});return True
    if not user:
        if path=='/' and handler.command=='GET':
            handler.send_response(303);handler.send_header('Location','/login');handler.send_header('Content-Length','0');handler.end_headers()
        else:send(handler,401,{'error':'Login required'})
        return True
    if handler.command in ('POST','DELETE','PUT','PATCH') and not valid_origin(handler):
        send(handler,403,{'error':'Origin check failed'});return True
    handler.manual_user=user
    return False

LOGIN_HTML='''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PBX Builder Login</title><style>body{font-family:Arial,sans-serif;background:#f6f8fb;display:grid;place-items:center;min-height:100vh;margin:0;color:#222}.card{background:white;border-radius:12px;box-shadow:0 4px 25px #0001;padding:30px;width:min(360px,85vw)}h1{font-size:23px;margin:0 0 6px}p{color:#667085;font-size:13px}label{display:block;margin:18px 0 6px;font-weight:bold;font-size:13px}input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #cbd5e1;border-radius:6px}button{background:#e87524;color:white;border:0;border-radius:7px;padding:12px;width:100%;margin-top:22px;font-weight:bold;cursor:pointer}#error{color:#b42318;min-height:18px}</style></head><body><div class="card"><h1>PBX Builder</h1><p>Sign in with your individual account.</p><form id="login"><label>Username</label><input name="username" autocomplete="username" required><label>Password</label><input name="password" type="password" autocomplete="current-password" required><p id="error" role="alert"></p><button>Sign in</button></form></div><script>document.querySelector('#login').addEventListener('submit',async e=>{e.preventDefault();const f=e.target;const error=document.querySelector('#error');error.textContent='';try{const r=await fetch('/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({username:new FormData(f).get('username'),password:new FormData(f).get('password')})});const d=await r.json();if(!r.ok)throw Error(d.error||'Login failed');location.replace('/live.html')}catch(ex){error.textContent=ex.message}})</script></body></html>'''

if __name__=='__main__':
    import argparse,getpass
    p=argparse.ArgumentParser()
    p.add_argument('action',choices=['add','disable','enable','reset','list'])
    p.add_argument('username',nargs='?')
    p.add_argument('--role',choices=['admin','standard'],default='standard')
    args=p.parse_args();init()
    if args.action=='list':
        with connection() as db:
            for row in db.execute('SELECT username,role,active FROM users ORDER BY username'):
                print(row['username'],row['role'],'active' if row['active'] else 'disabled')
    elif args.action=='add':
        pw=getpass.getpass('New password (14+ characters): ')
        if pw!=getpass.getpass('Confirm password: '):raise SystemExit('Passwords differ')
        create_user(args.username,pw,args.role);print('User created')
    elif args.action in ('disable','enable'):
        with connection() as db:
            cur=db.execute('UPDATE users SET active=? WHERE username=?',(args.action=='enable',_name(args.username)))
            if cur.rowcount!=1:raise SystemExit('User not found')
            if args.action=='disable':db.execute('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username=?)',(_name(args.username),))
        print('User updated')
    elif args.action=='reset':
        pw=getpass.getpass('New password (14+ characters): ')
        if pw!=getpass.getpass('Confirm password: '):raise SystemExit('Passwords differ')
        _password(pw);salt=secrets.token_hex(16)
        with connection() as db:
            row=db.execute('SELECT id FROM users WHERE username=?',(_name(args.username),)).fetchone()
            if not row:raise SystemExit('User not found')
            db.execute('UPDATE users SET salt=?,password_hash=? WHERE id=?',(salt,_digest(pw,salt),row['id']))
            db.execute('DELETE FROM sessions WHERE user_id=?',(row['id'],))
        print('Password reset; sessions revoked')

ADMIN_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>User Management | PBX Builder</title>\n<style>\n:root{font-family:Arial,Helvetica,sans-serif;color:#242b35;background:#f4f6f9}*{box-sizing:border-box}body{margin:0}header{background:#202c39;color:white;padding:18px 28px;display:flex;align-items:center;justify-content:space-between;gap:20px}header a{color:white;text-decoration:none}header strong{font-size:19px}main{max-width:1100px;margin:28px auto;padding:0 20px}h1{margin:0 0 6px;font-size:25px}.sub{color:#687585;margin:0 0 22px}.grid{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,2fr);gap:20px}.panel{background:white;border:1px solid #e3e7ec;border-radius:10px;padding:22px;box-shadow:0 1px 4px #00000008}h2{font-size:18px;margin:0 0 20px}label{display:block;font-size:13px;font-weight:600;margin-top:15px}input,select{font:inherit;border:1px solid #cbd2d9;border-radius:6px;width:100%;padding:10px;margin-top:6px}button{font:inherit;cursor:pointer;border:1px solid #cbd2d9;border-radius:6px;padding:9px 13px;background:white;color:#263747}.primary{background:#ea7622;color:white;border-color:#ea7622;font-weight:bold}.danger{color:#b42318;border-color:#f1aaa7}.tools{display:flex;gap:7px;flex-wrap:wrap}table{border-collapse:collapse;width:100%;font-size:13px}th{text-align:left;background:#f8fafb;color:#56616e}td,th{border-bottom:1px solid #e6e9ee;padding:12px 8px;vertical-align:middle}td:last-child{min-width:200px}.tag{padding:4px 7px;border-radius:20px;background:#e7f7ed;color:#177344;font-size:12px}.off{background:#f4e8e8;color:#a12626}#message{min-height:22px;margin:0 0 14px;font-size:14px}.error{color:#b42318}.ok{color:#187344}dialog{border:1px solid #dce1e8;border-radius:10px;max-width:440px;width:calc(100% - 24px);padding:24px;box-shadow:0 12px 50px #0003}dialog::backdrop{background:#10182880}dialog h2{margin:0 0 12px}.dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}.muted{color:#798493;font-size:12px}#users-error{color:#b42318}@media(max-width:850px){.grid{grid-template-columns:1fr}table{display:block;overflow:auto}}\n</style></head><body><header><strong>AATROX <span style="font-weight:normal">| User Management</span></strong><a href="/">← PBX Builder</a></header><main><h1>User Management</h1><p class="sub">Create and manage application accounts. Administrator access only.</p><div id="message" role="status" aria-live="polite"></div><div class="grid"><section class="panel"><h2>Create user</h2><form id="create-form"><label>Username<input name="username" maxlength="64" pattern="[a-zA-Z0-9._-]{3,64}" autocomplete="off" required></label><label>Role<select name="role"><option value="standard">Standard user</option><option value="admin">Administrator</option></select></label><label>Temporary password<input name="password" type="password" minlength="14" maxlength="256" autocomplete="new-password" required></label><p class="muted">Minimum 14 characters. Share passwords securely.</p><button class="primary" type="submit">Create user</button></form></section><section class="panel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><h2>Accounts</h2><button type="button" id="refresh">Refresh</button></div><p id="users-error" role="alert"></p><table><thead><tr><th>Username</th><th>Role</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody id="accounts"></tbody></table></section></div></main>\n<dialog id="editor"><form id="edit-form"><h2 id="edit-title">Edit user</h2><input type="hidden" name="id"><label id="role-wrapper">Role<select name="role"><option value="standard">Standard user</option><option value="admin">Administrator</option></select></label><label id="password-wrapper" hidden>New password<input name="password" type="password" minlength="14" maxlength="256" autocomplete="new-password"></label><p id="edit-note" class="muted"></p><div class="dialog-actions"><button type="button" id="cancel">Cancel</button><button type="submit" class="primary">Save changes</button></div></form></dialog>\n<script>\n\'use strict\';\nlet selfUser=null,users=[];const $=id=>document.getElementById(id);\nfunction notice(s,error=false){$(\'message\').textContent=s;$(\'message\').className=error?\'error\':\'ok\'}\nasync function api(path,options={}){const r=await fetch(path,{credentials:\'same-origin\',cache:\'no-store\',...options});let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||(\'Request failed: \'+r.status));return d}\nasync function post(path,data){return api(path,{method:\'POST\',headers:{\'Content-Type\':\'application/json\'},body:JSON.stringify(data)})}\nfunction cell(tr,text){let td=document.createElement(\'td\');td.textContent=text;tr.append(td);return td}\nfunction btn(label,fn,danger=false){const b=document.createElement(\'button\');b.type=\'button\';b.textContent=label;if(danger)b.className=\'danger\';b.addEventListener(\'click\',fn);return b}\nfunction edit(u,mode){const f=$(\'edit-form\');f.reset();f.elements.id.value=u.id;$(\'edit-title\').textContent=(mode===\'role\'?\'Change role: \':\'Reset password: \')+u.username;$(\'role-wrapper\').hidden=mode!==\'role\';$(\'password-wrapper\').hidden=mode!==\'password\';f.dataset.mode=mode;f.elements.role.value=u.role;f.elements.password.required=mode===\'password\';$(\'edit-note\').textContent=mode===\'password\'?\'This will immediately sign the user out of existing sessions.\':\'Changing a role will revoke existing sessions.\';$(\'editor\').showModal()}\nasync function action(u,op){let label=op===\'disable\'?\'disable\':\'enable\';if(!confirm(\'Are you sure you want to \'+label+\' \'+u.username+\'?\'))return;try{await post(\'/auth/users/\'+u.id+\'/status\',{active:op===\'enable\'});notice(\'Account updated\');await load()}catch(e){notice(e.message,true)}}\nasync function load(){try{const me=await api(\'/auth/me\');selfUser=me.user;if(selfUser?.role!==\'admin\'){location.replace(\'/\');return}const data=await api(\'/auth/users\');users=data.users;$(\'users-error\').textContent=\'\';const body=$(\'accounts\');body.replaceChildren();for(const u of users){const tr=document.createElement(\'tr\');cell(tr,u.username);cell(tr,u.role===\'admin\'?\'Administrator\':\'Standard\');const status=cell(tr,\'\');const tag=document.createElement(\'span\');tag.className=\'tag\'+(u.active?\'\':\' off\');tag.textContent=u.active?\'Active\':\'Disabled\';status.append(tag);cell(tr,u.created_at?u.created_at.slice(0,10):\'—\');const actions=cell(tr,\'\');const tools=document.createElement(\'div\');tools.className=\'tools\';tools.append(btn(\'Role\',()=>edit(u,\'role\')),btn(\'Reset password\',()=>edit(u,\'password\')));if(u.id!==selfUser.id)tools.append(btn(u.active?\'Disable\':\'Enable\',()=>action(u,u.active?\'disable\':\'enable\'),!!u.active));actions.append(tools);body.append(tr)}}catch(e){$(\'users-error\').textContent=e.message}}\n$(\'create-form\').addEventListener(\'submit\',async e=>{e.preventDefault();const f=e.currentTarget;try{await post(\'/auth/users\',{username:f.elements.username.value.trim(),password:f.elements.password.value,role:f.elements.role.value});f.reset();notice(\'User created\');await load()}catch(e){notice(e.message,true)}});\n$(\'edit-form\').addEventListener(\'submit\',async e=>{e.preventDefault();const f=e.currentTarget;const id=f.elements.id.value,mode=f.dataset.mode;try{if(mode===\'role\')await post(\'/auth/users/\'+id+\'/role\',{role:f.elements.role.value});else await post(\'/auth/users/\'+id+\'/password\',{password:f.elements.password.value});$(\'editor\').close();notice(mode===\'role\'?\'Role changed\':\'Password reset; existing sessions revoked\');await load()}catch(e){$(\'edit-note\').textContent=e.message}});\n$(\'cancel\').addEventListener(\'click\',()=>$(\'editor\').close());$(\'refresh\').addEventListener(\'click\',load);load();\n</script></body></html>'
