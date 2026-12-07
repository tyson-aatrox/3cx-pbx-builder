import importlib
import os
import tempfile
import pathlib
import unittest
import threading
import http.server
import urllib.request
import urllib.error
import json
from unittest.mock import patch

class PilotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        data=pathlib.Path(cls.tmp.name)
        cls.old={name:os.environ.get(name) for name in ('DATA_DIR','INTERNAL_KEY_FILE','CENTRAL_INTERNAL_KEY_FILE','AUDIT_DB')}
        for name in ('INTERNAL_KEY_FILE','CENTRAL_INTERNAL_KEY_FILE'):
            p=data/name;p.write_text(name+'x'*64)
            os.environ[name]=str(p)
        os.environ['DATA_DIR']=str(data)
        os.environ['AUDIT_DB']=str(data/'holiday.sqlite3')
        cls.shared=importlib.import_module('shared_connection')
        cls.mod=importlib.import_module('unified_server')
    @classmethod
    def tearDownClass(cls):
        for name,val in cls.old.items():
            if val is None:os.environ.pop(name,None)
            else:os.environ[name]=val
        cls.tmp.cleanup()

    def test_distinct_keys(self):
        self.assertNotEqual(self.mod.central_legacy.API_KEY,self.mod.pbx_server.INTERNAL_KEY)

    def test_route_namespace(self):
        self.assertIn('/auth/',self.mod.PBX_PREFIXES)
        self.assertIn('/api/live/',self.mod.PBX_PREFIXES)
        self.assertNotIn('/v1/',self.mod.PBX_PREFIXES)

    def test_writes_off_by_default(self):
        with patch.dict(os.environ, {'PILOT_WRITES_UNLOCKED':'0','PBX_LIVE_WRITE_ENABLED':'1'}):
            self.assertFalse(self.mod.pbx_server.allow_write({'host':'aatroxdemo.3cx.com.au'}))
        with patch.dict(os.environ, {'HOLIDAY_WRITES_ENABLED':'0','HOLIDAY_WRITES_DEMO_ONLY':'1'}):
            self.assertFalse(self.mod.central_legacy.holiday_writes.enabled())

    def test_http_route_isolation(self):
        self.mod.pbx_server.manual_auth.init()
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),self.mod.UnifiedHandler)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        origin='http://127.0.0.1:'+str(server.server_port)
        def call(path,headers=None):
            try:
                with urllib.request.urlopen(urllib.request.Request(origin+path,headers=headers or {}),timeout=3) as r:
                    return r.status,json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code,json.loads(e.read())
        try:
            self.assertEqual(call('/health')[0],200)
            self.assertEqual(call('/v1/capabilities')[0],403)
            self.assertEqual(call('/auth/me')[0],403)
            self.assertEqual(call('/v1/capabilities',{'X-Internal-Key':self.mod.central_legacy.API_KEY})[0],200)
            self.assertEqual(call('/auth/me',{'X-PBX-Internal-Key':self.mod.pbx_server.INTERNAL_KEY})[0],401)
            self.assertEqual(call('/auth/me',{'X-Internal-Key':self.mod.central_legacy.API_KEY})[0],403)
            self.assertEqual(call('/v1/capabilities',{'X-PBX-Internal-Key':self.mod.pbx_server.INTERNAL_KEY})[0],403)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_mutations_hard_locked(self):
        self.assertIn('/api/live/commit',self.mod.PILOT_BLOCKED_WRITES)
        self.assertIn('/v1/holiday-write-commit',self.mod.PILOT_BLOCKED_WRITES)

    def test_pilot_write_window_fails_closed_without_opt_in_and_target(self):
        demo={'host':'aatroxdemo.3cx.com.au','base':'https://aatroxdemo.3cx.com.au'}
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1',
               'PBX_WRITE_ALLOWED_HOST':'aatroxdemo.3cx.com.au','PILOT_TEST_EXTENSION_NUMBER':''}
        with patch.dict(os.environ,flags):
            self.assertFalse(self.mod.pbx_server.allow_write(demo))
            self.assertFalse(self.mod.pbx_server.pilot_write_window_open())
        flags['PILOT_TEST_EXTENSION_NUMBER']='8999'
        flags['PILOT_WRITES_UNLOCKED']='0'
        with patch.dict(os.environ,flags):
            self.assertFalse(self.mod.pbx_server.allow_write(demo))
        flags['PILOT_WRITES_UNLOCKED']='1'
        flags['PBX_WRITE_ALLOWED_HOST']='other.example.com'
        with patch.dict(os.environ,flags):
            self.assertFalse(self.mod.pbx_server.allow_write(demo))

    def test_pilot_write_scope_only_exact_disposable_extension_last_name(self):
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1',
               'PBX_WRITE_ALLOWED_HOST':'aatroxdemo.3cx.com.au','PILOT_TEST_EXTENSION_NUMBER':'8999'}
        session={'host':'aatroxdemo.3cx.com.au','base':'https://aatroxdemo.3cx.com.au'}
        before={'Id':7,'Number':'8999','FirstName':'Test','LastName':'Original','EmailAddress':''}
        edit={'Id':7,'changes':{'LastName':'PilotVerified'}}
        plan={'action':'edit-extensions','count':1,'before':[before],'edits':[edit]}
        with patch.dict(os.environ,flags):
            self.assertTrue(self.mod.pbx_server.pilot_plan_allowed(session,plan))
            self.assertFalse(self.mod.pbx_server.pilot_plan_allowed({'host':'example.com','base':'https://example.com'},plan))
            self.assertFalse(self.mod.pbx_server.pilot_plan_allowed(session,{**plan,'action':'bulk-update'}))
            self.assertFalse(self.mod.pbx_server.pilot_plan_allowed(session,{**plan,'action':'create'}))
            self.assertFalse(self.mod.pbx_server.pilot_plan_allowed(session,{**plan,'edits':[{'Id':7,'changes':{'EmailAddress':'a@b.com'}}]}))
            self.assertFalse(self.mod.pbx_server.pilot_plan_allowed(session,{**plan,'before':[{**before,'Number':'8000'}]}))
            self.assertFalse(self.mod.pbx_server.pilot_plan_allowed(session,{**plan,'count':2}))
            self.assertFalse(self.mod.pbx_server.allow_department_write(session))

    def test_allowlisted_bulk_policy(self):
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1',
               'PBX_WRITE_ALLOWED_HOST':'aatroxdemo.3cx.com.au','PBX_PILOT_USER_WRITE_NUMBERS':'8998,8999'}
        session={'host':'aatroxdemo.3cx.com.au','base':'https://aatroxdemo.3cx.com.au'}
        before=[{'Id':7,'Number':'8998'},{'Id':8,'Number':'8999'}]
        plan={'action':'bulk-update','count':2,'before':before,'ids':[7,8],'changes':{'LastName':'PilotVerified'}}
        policy=self.mod.pbx_server.pilot_plan_allowed
        with patch.dict(os.environ,flags):
            self.assertTrue(policy(session,plan))
            self.assertTrue(policy(session,{**plan,'action':'edit-extensions','edits':[{'Id':7,'changes':{'FirstName':'First'}},{'Id':8,'changes':{'LastName':'Last'}}]}))
            self.assertFalse(policy(session,{**plan,'action':'create'}))
            self.assertFalse(policy(session,{**plan,'action':'bulk-department'}))
            self.assertFalse(policy(session,{**plan,'changes':{'Groups':[]}}))
            self.assertFalse(policy(session,{**plan,'action':'edit-extensions','edits':[{'Id':7,'changes':{'MobileNumber':'123'}},{'Id':8,'changes':{'OutboundCallerID':'456'}}]}))
            self.assertFalse(policy(session,{**plan,'before':[before[0],{'Id':8,'Number':'1000'}]}))
            self.assertFalse(policy(session,{**plan,'ids':[8,7]}))
            self.assertFalse(policy({**session,'base':'https://aatroxdemo.3cx.com.au:5001'},plan))
        with patch.dict(os.environ,{**flags,'PILOT_WRITES_UNLOCKED':'0'}):
            self.assertFalse(policy(session,plan))
        with patch.dict(os.environ,{**flags,'PBX_PILOT_USER_WRITE_NUMBERS':'8999,*'}):
            self.assertFalse(policy(session,plan))

    def test_phone_policy_requires_explicit_opt_in_and_demo_allowlist(self):
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1','PBX_WRITE_ALLOWED_HOST':'aatroxdemo.3cx.com.au','PBX_PILOT_USER_WRITE_NUMBERS':'101,102','PBX_PILOT_PHONE_WRITES_ENABLED':'0'}
        demo={'host':'aatroxdemo.3cx.com.au','base':'https://aatroxdemo.3cx.com.au'}
        before=[{'Id':1,'Number':'101','MobileNumber':''},{'Id':2,'Number':'102','MobileNumber':''}]
        bulk={'action':'bulk-update','count':2,'ids':[1,2],'before':before,'changes':{'MobileNumber':'0400000000'}}
        inline={**bulk,'action':'edit-extensions','edits':[{'Id':1,'changes':{'MobileNumber':'0400000000'}},{'Id':2,'changes':{'MobileNumber':'0400000001'}}]}
        policy=self.mod.pbx_server.pilot_plan_allowed
        with patch.dict(os.environ,flags):
            self.assertFalse(policy(demo,bulk));self.assertFalse(policy(demo,inline))
        with patch.dict(os.environ,{**flags,'PBX_PILOT_PHONE_WRITES_ENABLED':'1'}):
            self.assertTrue(policy(demo,bulk));self.assertTrue(policy(demo,inline))
            self.assertFalse(policy({'host':'prod.example.com','base':'https://prod.example.com'},bulk))
            self.assertFalse(policy(demo,{**bulk,'before':[before[0],{**before[1],'Number':'103'}]}))
            self.assertFalse(policy(demo,{**bulk,'changes':{'RoleName':'system_owners'}}))
            self.assertFalse(policy(demo,{**bulk,'action':'create'}))
            with patch.dict(os.environ,{'PBX_PILOT_USER_WRITE_NUMBERS':'','PILOT_TEST_EXTENSION_NUMBER':'101'}):
                self.assertFalse(policy(demo,bulk))

    def test_sandbox_exact_host_and_phone_scope(self):
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1','PBX_WRITE_ALLOWED_HOST':'crouchlab.3cx.com.au','PBX_PILOT_USER_WRITE_NUMBERS':'101,102','PBX_PILOT_PHONE_WRITES_ENABLED':'1'}
        session={'host':'crouchlab.3cx.com.au','base':'https://crouchlab.3cx.com.au'}
        plan={'action':'bulk-update','count':2,'ids':[1,2],'before':[{'Id':1,'Number':'101'},{'Id':2,'Number':'102'}],'changes':{'MobileNumber':'0400000000'}}
        policy=self.mod.pbx_server.pilot_plan_allowed
        with patch.dict(os.environ,flags):
            self.assertTrue(policy(session,plan))
            for host in ('aatroxdemo.3cx.com.au','prod.example.com','crouchlab.3cx.com.au.example.com'):
                self.assertFalse(policy({'host':host,'base':'https://'+host},plan))
            self.assertFalse(policy({**session,'base':'https://crouchlab.3cx.com.au:5001'},plan))
            self.assertFalse(policy(session,{**plan,'before':[plan['before'][0],{'Id':2,'Number':'103'}]}))
            self.assertFalse(policy(session,{**plan,'action':'create'}))
        for override in ({'PILOT_WRITES_UNLOCKED':'0'},{'PBX_PILOT_PHONE_WRITES_ENABLED':'0'},{'PBX_WRITE_ALLOWED_HOST':'prod.example.com'}):
            with patch.dict(os.environ,{**flags,**override}):
                self.assertFalse(policy(session,plan))

    def test_sandbox_department_policy(self):
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1','PBX_WRITE_ALLOWED_HOST':'crouchlab.3cx.com.au','PBX_PILOT_USER_WRITE_NUMBERS':'901,902,903','PBX_BULK_DEPARTMENT_WRITE_ENABLED':'1'}
        session={'host':'crouchlab.3cx.com.au','base':'https://crouchlab.3cx.com.au'}
        row={'user':{'Id':1,'Number':'901'},'membership':{'GroupId':5,'RoleName':'users'}}
        plan={'action':'bulk-department','count':1,'ids':[1],'before':[row],'GroupId':9,'targetName':'Lab Sales'}
        policy=self.mod.pbx_server.pilot_plan_allowed
        with patch.dict(os.environ,flags):
            self.assertTrue(policy(session,plan))
            for bad in ({'targetName':'Other'},{'GroupId':0},{'ids':[2]},{'count':2},{'before':[None]},{'before':[{**row,'user':{'Id':1,'Number':'904'}}]},{'before':[{**row,'membership':{'GroupId':5,'RoleName':'system_owners'}}]}):
                self.assertFalse(policy(session,{**plan,**bad}))
            self.assertFalse(policy({'host':'aatroxdemo.3cx.com.au','base':'https://aatroxdemo.3cx.com.au'},plan))
        for override in ({'PBX_BULK_DEPARTMENT_WRITE_ENABLED':'0'},{'PILOT_WRITES_UNLOCKED':'0'},{'PBX_LIVE_WRITE_ENABLED':'0'}):
            with patch.dict(os.environ,{**flags,**override}):
                self.assertFalse(policy(session,plan))

    def test_pilot_holiday_hard_block_even_if_pbx_write_window_enabled(self):
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1',
               'PBX_WRITE_ALLOWED_HOST':'aatroxdemo.3cx.com.au','PILOT_TEST_EXTENSION_NUMBER':'8999'}
        with patch.dict(os.environ,flags):
            self.assertIn('/v1/holiday-write-prepare',self.mod.PILOT_BLOCKED_WRITES)
            self.assertIn('/v1/holiday-write-commit',self.mod.PILOT_BLOCKED_WRITES)
            self.assertIn('/v1/prompt-upload',self.mod.PILOT_BLOCKED_WRITES)
            self.assertTrue(self.mod.pbx_server.pilot_write_window_open())

    def test_api_commit_remains_guarded_by_application_login(self):
        # Even with explicit pilot flags, direct access to middleware
        # cannot bypass utility key, local login or review approval.
        self.mod.pbx_server.manual_auth.init()
        flags={'PBX_LIVE_WRITE_ENABLED':'1','PILOT_WRITES_UNLOCKED':'1',
               'PBX_WRITE_ALLOWED_HOST':'aatroxdemo.3cx.com.au','PILOT_TEST_EXTENSION_NUMBER':'8999'}
        with patch.dict(os.environ,flags):
            server=http.server.ThreadingHTTPServer(('127.0.0.1',0),self.mod.UnifiedHandler)
            thread=threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                url=f'http://127.0.0.1:{server.server_port}/api/live/commit'
                def call(headers):
                    request=urllib.request.Request(url,data=b'{"approval":"fake"}',headers=headers,method='POST')
                    try:
                        with urllib.request.urlopen(request,timeout=3) as response:
                            return response.status
                    except urllib.error.HTTPError as e:
                        return e.code
                self.assertEqual(call({}),403)
                self.assertIn(call({'X-PBX-Internal-Key':self.mod.pbx_server.INTERNAL_KEY}), (401,403))
            finally:
                server.shutdown();server.server_close();thread.join(timeout=2)

    def test_shared_login_requires_https(self):
        with self.assertRaises(ValueError):
            self.shared.authenticate('http://aatroxdemo.3cx.com.au','user','pass')

    def test_shared_login_mocked(self):
        with patch.object(self.shared,'request_bytes',side_effect=[
            (200,b'{"Token":{"access_token":"' + b'a'*50 + b'"}}',{}),
            (200,b'{}',{'X-3CX-Version':'20.0.10'})]) as request:
            token,version=self.shared.authenticate('https://aatroxdemo.3cx.com.au','owner','password','')
            self.assertEqual(len(token),50)
            self.assertEqual(version,'20.0.10')
            self.assertEqual(request.call_count,2)

if __name__=='__main__':unittest.main()
