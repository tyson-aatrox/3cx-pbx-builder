import sys
import os
import urllib.error
import unittest
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'middleware'))
import user_operations as ops


class UserTests(unittest.TestCase):
    def setUp(self):
        self.session={'base':'https://pbx.example.com','token':'test'}
        self.users=[{'Id':1,'Number':'100','FirstName':'Alice','LastName':'Smith','EmailAddress':'a@example.com'}]
        self.groups=[{'Id':5,'Name':'DEFAULT','Number':'GRP0000'}]

    def mock_api(self,session,path,method='GET',body=None):
        if path.startswith('/xapi/v1/Parameters'):return 200,{'value':[{'Name':'ENL','Value':'3'}]}
        if path.startswith('/xapi/v1/Groups?'):return 200,{'value':self.groups}
        if path.startswith('/xapi/v1/Users?'):return 200,{'value':[dict(u) for u in self.users]}
        if path=='/xapi/v1/Users' and method=='POST':
            if any(u['Number']==body['Number'] for u in self.users):raise ops.Problem(409,'Duplicate')
            new={'Id':max(u['Id'] for u in self.users)+1,**{k:body[k] for k in ('Number','FirstName','LastName','EmailAddress')}}
            self.users.append(new)
            return 201,new
        if path.startswith('/xapi/v1/Users(') and method=='GET':
            uid=int(path.split('(',1)[1].split(')')[0]);row=next(u for u in self.users if u['Id']==uid)
            return 200,{**row,'Groups':[{'GroupId':5}]}
        if path.startswith('/xapi/v1/Users(') and method=='PATCH':
            uid=int(path.split('(',1)[1].split(')')[0]);row=next(u for u in self.users if u['Id']==uid)
            row.update(body)
            return 204,{}
        raise AssertionError('Unexpected XAPI request '+method+' '+path)

    def test_create_preview_retains_fields_and_commit_locked(self):
        with patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'create','users':[{'Number':'201','FirstName':'Bob','LastName':'Hill','EmailAddress':'b@example.com','GroupId':5,'MobileNumber':'+61 400 000 000','OutboundCallerID':'61200000000','RoleName':'managers'}]})
            self.assertEqual(plan['count'],1)
            self.assertEqual(plan['preview'][0]['MobileNumber'],'+61 400 000 000')
            self.assertEqual(plan['preview'][0]['OutboundCallerID'],'61200000000')
            self.assertEqual(plan['preview'][0]['RoleName'],'managers')
            with self.assertRaisesRegex(ops.Problem,'Creation writes remain locked'):
                ops.commit(self.session,plan)
            self.assertEqual(len(self.users),1)

    def test_enl_exact_and_fail_closed(self):
        for digits in (2,3,4,5):
            with patch.object(ops,'_json',return_value=(200,{'value':[{'Name':'ENL','Value':str(digits)},{'Name':'OTHER','Value':'not returned'}]})):
                self.assertEqual(ops.configured_digits(self.session),digits)
        for rows in ([],[{'Name':'OTHER','Value':'3'}],[{'Name':'ENL','Value':'6'}],[{'Name':'ENL','Value':'3'},{'Name':'ENL','Value':'4'}]):
            with patch.object(ops,'_json',return_value=(200,{'value':rows})):
                self.assertIsNone(ops.configured_digits(self.session))
        with patch.object(ops,'_json',side_effect=self.mock_api):
            with self.assertRaisesRegex(ops.Problem,'configured ENL'):
                ops.prepare(self.session,{'action':'create','users':[{'Number':'2010','FirstName':'Bob','LastName':'Hill','GroupId':5}]})

    def test_named_enl_and_inferred_draft_only(self):
        import urllib.error
        def fake(session,path,method='GET',body=None):
            if 'GetParameterByName' in path:
                return 200,{'Name':'ENL','Value':'4'}
            raise AssertionError(path)
        with patch.object(ops,'_json',side_effect=fake):
            self.assertEqual(ops.configured_digits(self.session),4)
        def missing(session,path,method='GET',body=None):
            if '/Parameters' in path:
                raise urllib.error.HTTPError(path,403,'Forbidden',{},None)
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=missing):
            info=ops.numbering_info(self.session)
            self.assertEqual(info,{'digits':3,'source':'imported-users','verified':False})
            self.assertIsNone(ops.numbering_info(self.session,[{'Number':'100'},{'Number':'1000'}])['digits'])
            plan=ops.prepare(self.session,{'action':'create','users':[{'Number':'201','FirstName':'A','LastName':'B','GroupId':5}]})
            self.assertFalse(plan['numbering']['verified'])
            with self.assertRaisesRegex(ops.Problem,'Creation writes remain locked'):
                ops.commit(self.session,plan)

    def test_parameter_failure_does_not_block_uniform_draft_review(self):
        import urllib.error
        for error in (urllib.error.HTTPError('https://pbx.example.com',500,'Error',{},None),
                      urllib.error.HTTPError('https://pbx.example.com',502,'Bad gateway',{},None),
                      urllib.error.URLError('Unavailable'), TimeoutError('Timed out'),
                      ops.json.JSONDecodeError('Invalid JSON','',0)):
            with self.subTest(error=type(error).__name__):
                def fake(session,path,method='GET',body=None):
                    if '/Parameters' in path: raise error
                    self.assertEqual(method,'GET')
                    return self.mock_api(session,path,method,body)
                with patch.object(ops,'_json',side_effect=fake):
                    self.assertEqual(ops.numbering_info(self.session),{'digits':3,'source':'imported-users','verified':False})
                    plan=ops.prepare(self.session,{'action':'create','users':[{'Number':'101','FirstName':'A','LastName':'B','GroupId':5}]})
                    self.assertFalse(plan['numbering']['verified'])
                    with self.assertRaisesRegex(ops.Problem,'Creation writes remain locked'):
                        ops.commit(self.session,plan)
                    with self.assertRaises(ops.Problem):
                        ops.prepare(self.session,{'action':'create','users':[{'Number':'100','FirstName':'A','LastName':'B','GroupId':5}]})
    def test_named_parameter_scalar_and_unrelated_scalar(self):
        for response in ('3',3,{'value':'3'},{'value':3}):
            with patch.object(ops,'_json',return_value=(200,response)):
                self.assertEqual(ops.configured_digits(self.session),3)
        def fake(session,path,method='GET',body=None):
            return (200,{'value':[]}) if 'GetParameterByName' in path else (200,{'value':'3'})
        with patch.object(ops,'_json',side_effect=fake):
            self.assertIsNone(ops.configured_digits(self.session))

    def test_optional_phone_fields_independent_of_nested_roles(self):
        import urllib.error
        def fake(session,path,method='GET',body=None):
            self.assertEqual(method,'GET')
            if 'MobileNumber' in path:
                raise urllib.error.HTTPError(path,400,'Unsupported property',{},None)
            if '$expand=Groups($expand=Rights)' in path:
                return 200,{'value':[{**self.users[0],'Groups':[{'GroupId':5,'Name':'DEFAULT','Rights':{'RoleName':'managers'}}]}]}
            if 'Id,Number,Mobile' in path:
                return 200,{'value':[{'Id':1,'Number':'100','Mobile':'+61400000000','AuthPassword':'not returned'}]}
            if 'Id,Number,OutboundCallerID' in path:
                return 200,{'value':[{'Id':1,'Number':'100','OutboundCallerID':'61200000000'}]}
            raise AssertionError(path)
        with patch.object(ops,'_json',side_effect=fake):
            row=ops.all_users(self.session,include_groups=True)[0]
            self.assertEqual(row['MobileNumber'],'+61400000000')
            self.assertEqual(row['OutboundCallerID'],'61200000000')
            self.assertEqual(row['Groups'][0]['Rights']['RoleName'],'managers')
            self.assertNotIn('AuthPassword',row)

    def test_create_rejects_unapproved_fields_and_roles(self):
        base={'Number':'201','FirstName':'Bob','LastName':'Hill','GroupId':5}
        for extra in ({'RoleName':'invalid'},{'MobileNumber':'not a phone'},{'OutboundCallerID':[]},{'RecordCalls':True}):
            with self.assertRaises(ops.Problem):ops._clean_user({**base,**extra})

    def test_duplicate_blocked_before_write(self):
        with patch.object(ops,'_json',side_effect=self.mock_api):
            with self.assertRaises(ops.Problem):
                ops.prepare(self.session,{'action':'create','users':[{'Number':'100','FirstName':'New','LastName':'User','GroupId':5}]})

    def test_bulk_only_changes_selected_fields(self):
        with patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1],'changes':{'LastName':'Changed'}})
            self.assertEqual(self.users[0]['LastName'],'Smith')
            r=ops.commit(self.session,plan)
            self.assertTrue(r['complete'])
            self.assertEqual(self.users[0]['LastName'],'Changed')
            self.assertEqual(self.users[0]['FirstName'],'Alice')
            self.assertEqual(self.users[0]['EmailAddress'],'a@example.com')

    def test_stale_edits_rejected(self):
        with patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1],'changes':{'LastName':'Changed'}})
            self.users[0]['LastName']='Someone Else'
            with self.assertRaises(ops.Problem):ops.commit(self.session,plan)
            self.assertEqual(self.users[0]['LastName'],'Someone Else')


    def test_existing_phone_preview_is_read_only(self):
        self.users[0].update({'MobileNumber':'','OutboundCallerID':'61200000000'})
        with patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'edit-extensions','edits':[{'Id':1,'changes':{'MobileNumber':'+61400000000','OutboundCallerID':''}}]})
            self.assertEqual(plan['preview'][0]['before']['OutboundCallerID'],'61200000000')
            self.assertEqual(plan['preview'][0]['after']['MobileNumber'],'+61400000000')
            with self.assertRaisesRegex(ops.Problem,'Phone and caller ID writes remain locked'):
                ops.commit(self.session,plan)
            with self.assertRaises(ops.Problem):ops._clean_changes({'MobileNumber':'123'})
            self.assertEqual(self.users[0]['MobileNumber'],'')
        self.users[0].pop('MobileNumber')
        with patch.object(ops,'_json',side_effect=self.mock_api):
            with self.assertRaisesRegex(ops.Problem,'Current phone fields could not be verified'):
                ops.prepare(self.session,{'action':'edit-extensions','edits':[{'Id':1,'changes':{'MobileNumber':'123'}}]})

    def test_inline_imported_extensions_have_separate_changes(self):
        self.users.append({'Id':2,'Number':'101','FirstName':'Ben','LastName':'Jones','EmailAddress':'b@example.com'})
        with patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'edit-extensions','edits':[
                {'Id':1,'changes':{'FirstName':'Alicia'}},
                {'Id':2,'changes':{'EmailAddress':'new@example.com'}}
            ]})
            self.assertEqual(plan['count'],2)
            self.assertEqual(plan['preview'][0]['before']['FirstName'],'Alice')
            self.assertEqual(plan['preview'][1]['after']['EmailAddress'],'new@example.com')
            self.assertEqual(self.users[0]['FirstName'],'Alice')  # prepare is read-only
            result=ops.commit(self.session,plan)
            self.assertTrue(result['complete'])
            self.assertEqual(self.users[0]['FirstName'],'Alicia')
            self.assertEqual(self.users[0]['EmailAddress'],'a@example.com')
            self.assertEqual(self.users[1]['EmailAddress'],'new@example.com')
            self.assertEqual(self.users[1]['FirstName'],'Ben')

    def test_inline_stale_rejects_all_before_first_write(self):
        self.users.append({'Id':2,'Number':'101','FirstName':'Ben','LastName':'Jones','EmailAddress':'b@example.com'})
        with patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'edit-extensions','edits':[
                {'Id':1,'changes':{'FirstName':'Alicia'}},
                {'Id':2,'changes':{'EmailAddress':'new@example.com'}}
            ]})
            self.users[1]['LastName']='External Change'
            with self.assertRaisesRegex(ops.Problem,'changed after review'):
                ops.commit(self.session,plan)
            self.assertEqual(self.users[0]['FirstName'],'Alice')

    def test_inline_rejects_unsafe_fields_duplicates_and_noops(self):
        with patch.object(ops,'_json',side_effect=self.mock_api):
            bad=[
                [{'Id':1,'changes':{'AuthPassword':'new'}}],
                [{'Id':1,'changes':{'GroupId':'4'}}],
                [{'Id':1,'changes':{'FirstName':'Alice'}}],
                [{'Id':1,'changes':{'LastName':'One'}},{'Id':1,'changes':{'EmailAddress':'n@a.io'}}],
                [{'Id':999,'changes':{'FirstName':'New'}}],
            ]
            for edits in bad:
                with self.subTest(edits=edits),self.assertRaises(ops.Problem):
                    ops.prepare(self.session,{'action':'edit-extensions','edits':edits})

    def test_inline_partial_failure_stops_remaining_writes(self):
        self.users.append({'Id':2,'Number':'101','FirstName':'Ben','LastName':'Jones','EmailAddress':'b@example.com'})
        patches=[]
        def fail_first(session,path,method='GET',body=None):
            if method=='PATCH':
                patches.append(path)
                raise ops.Problem(409,'PBX write rejected')
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fail_first):
            plan=ops.prepare(self.session,{'action':'edit-extensions','edits':[
                {'Id':1,'changes':{'LastName':'A'}},
                {'Id':2,'changes':{'LastName':'B'}}
            ]})
            result=ops.commit(self.session,plan)
            self.assertFalse(result['complete'])
            self.assertEqual(patches,['/xapi/v1/Users(1)'])
            self.assertEqual(self.users[1]['LastName'],'Jones')

    def _phone_demo(self):
        self.session.update(host='demo-pbx.example.com',base='https://demo-pbx.example.com')
        self.users[0].update(Mobile='',OutboundCallerID='61200000000')
        self.users.append({'Id':2,'Number':'101','FirstName':'Ben','LastName':'Jones','EmailAddress':'b@example.com','Mobile':'0400000000','OutboundCallerID':'61200000001'})
        return {'PILOT_WRITES_UNLOCKED':'1','PBX_LIVE_WRITE_ENABLED':'1','PBX_PILOT_ALLOWED_HOSTS':'demo-pbx.example.com,pilot-pbx.example.com','PBX_WRITE_ALLOWED_HOST':'demo-pbx.example.com','PBX_PILOT_USER_WRITE_NUMBERS':'100,101','PBX_PILOT_PHONE_WRITES_ENABLED':'1'}

    def test_phone_individual_exact_patch_and_clear(self):
        flags=self._phone_demo(); writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':
                self.assertNotIn('MobileNumber',body)
                writes.append((path,dict(body)))
            return self.mock_api(session,path,method,body)
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=fake):
            changes={'MobileNumber':'+61 400 000 000','OutboundCallerID':''}
            plan=ops.prepare(self.session,{'action':'edit-extensions','edits':[{'Id':1,'changes':changes}]})
            self.assertTrue(ops.commit(self.session,plan)['complete'])
            self.assertEqual(writes,[('/xapi/v1/Users(1)',{'Mobile':'+61 400 000 000','OutboundCallerID':''})])
            self.assertEqual(self.users[0]['Mobile'],'+61 400 000 000')
            self.assertEqual(self.users[0]['LastName'],'Smith')
            self.assertEqual(self.users[1]['Mobile'],'0400000000')

    def test_phone_bulk_exact_patch_and_preview(self):
        flags=self._phone_demo(); writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':
                self.assertNotIn('MobileNumber',body)
                writes.append((path,dict(body)))
            return self.mock_api(session,path,method,body)
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=fake):
            changes={'OutboundCallerID':'61200000002'}
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':changes})
            self.assertEqual(plan['preview'][1]['before']['OutboundCallerID'],'61200000001')
            self.assertTrue(ops.commit(self.session,plan)['complete'])
            self.assertEqual(writes,[('/xapi/v1/Users(1)',changes),('/xapi/v1/Users(2)',changes)])
            self.assertEqual(self.users[1]['Mobile'],'0400000000')

    def test_phone_stale_or_missing_blocks_entire_batch(self):
        flags=self._phone_demo(); writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':writes.append(path)
            return self.mock_api(session,path,method,body)
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=fake):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'MobileNumber':'0400000001'}})
            self.users[1]['Mobile']='0400000002'
            with self.assertRaisesRegex(ops.Problem,'changed after review'):ops.commit(self.session,plan)
            self.users[1].pop('Mobile')
            with self.assertRaisesRegex(ops.Problem,'changed after review'):ops.commit(self.session,plan)
            with self.assertRaisesRegex(ops.Problem,'Current phone fields could not be verified'):
                ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'MobileNumber':'0400000001'}})
            self.assertEqual(writes,[])

    def test_phone_missing_readback_is_not_successful_clear(self):
        flags=self._phone_demo(); writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':
                writes.append(path);self.users[0].pop('OutboundCallerID');return 204,{}
            return self.mock_api(session,path,method,body)
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=fake):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'OutboundCallerID':''}})
            result=ops.commit(self.session,plan)
            self.assertFalse(result['complete']);self.assertEqual(result['applied'],0)
            self.assertEqual(writes,['/xapi/v1/Users(1)'])

    def test_phone_timeout_stops_batch_without_retry(self):
        flags=self._phone_demo();writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':writes.append(path);raise TimeoutError('unknown outcome')
            return self.mock_api(session,path,method,body)
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=fake):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'OutboundCallerID':'61200000002'}})
            result=ops.commit(self.session,plan)
            self.assertFalse(result['complete']);self.assertEqual(writes,['/xapi/v1/Users(1)'])

    def test_phone_policy_and_validation(self):
        flags=self._phone_demo()
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'MobileNumber':'0400000001'}})
            for override in ({'PBX_PILOT_PHONE_WRITES_ENABLED':'0'},{'PBX_PILOT_USER_WRITE_NUMBERS':'100'},{'PILOT_WRITES_UNLOCKED':'0'}):
                with patch.dict(os.environ,override),self.assertRaises(ops.Problem):ops.commit(self.session,plan)
            with self.assertRaises(ops.Problem):ops.commit({**self.session,'host':'production.example.com'},plan)
            self.assertEqual(self.users[0]['Mobile'],'')
        for field, value in [('MobileNumber','++61'),('MobileNumber','---'),('OutboundCallerID','anonymous'),('OutboundCallerID','12'),('OutboundCallerID','12 34')]:
            with self.subTest(field=field,value=value),self.assertRaises(ops.Problem):ops._clean_changes({field:value},allow_phone_preview=True)

    def test_sandbox_mobile_commit_and_cross_host_denial(self):
        flags=self._phone_demo()
        flags['PBX_WRITE_ALLOWED_HOST']='pilot-pbx.example.com'
        self.session.update(host='pilot-pbx.example.com',base='https://pilot-pbx.example.com')
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=self.mock_api):
            plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'MobileNumber':'0400000001'}})
            with self.assertRaises(ops.Problem):
                ops.commit({**self.session,'host':'demo-pbx.example.com','base':'https://demo-pbx.example.com'},plan)
            self.assertTrue(ops.commit(self.session,plan)['complete'])
            self.assertTrue(all(u['Mobile']=='0400000001' for u in self.users))

    def test_mobile_bulk_xapi_alias_and_clear(self):
        flags=self._phone_demo(); writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='GET' and 'MobileNumber' in path:
                raise urllib.error.HTTPError(path,400,'Unknown property',{},None)
            if method=='PATCH':
                if 'MobileNumber' in body:
                    raise urllib.error.HTTPError(path,400,'Unknown property',{},None)
                writes.append((path,dict(body)))
            return self.mock_api(session,path,method,body)
        with patch.dict(os.environ,flags),patch.object(ops,'_json',side_effect=fake):
            for value in ('0400000001',''):
                plan=ops.prepare(self.session,{'action':'bulk-update','ids':[1,2],'changes':{'MobileNumber':value}})
                self.assertEqual(plan['preview'][0]['after']['MobileNumber'],value)
                self.assertTrue(ops.commit(self.session,plan)['complete'])
                self.assertEqual(writes[-2:],[('/xapi/v1/Users(1)',{'Mobile':value}),('/xapi/v1/Users(2)',{'Mobile':value})])
                self.assertTrue(all(u['Mobile']==value for u in self.users))
                self.assertEqual(self.users[0]['OutboundCallerID'],'61200000000')

    def test_expanded_users_return_display_memberships_only(self):
        def fake(session,path,method='GET',body=None):
            if '$expand=Groups' in path:
                return 200,{'value':[{'Id':1,'Number':'100','FirstName':'Alice','LastName':'Smith',
                    'EmailAddress':'a@example.com','AuthPassword':'must-not-return',
                    'Groups':[{'GroupId':5,'Name':'DEFAULT','Rights':{'RoleName':'users'},'Secret':'redacted'}]}]}
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake):
            actual=ops.all_users(self.session,include_groups=True)
            self.assertEqual(actual[0]['Groups'][0]['GroupId'],5)
            self.assertNotIn('AuthPassword',actual[0])
            self.assertNotIn('Secret',actual[0]['Groups'][0])

    def test_expansion_can_fall_back_when_pbxs_do_not_support_it(self):
        import urllib.error
        def fake(session,path,method='GET',body=None):
            if '$expand=Groups' in path:raise urllib.error.HTTPError(path,400,'Unsupported expand',{},None)
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake):
            actual=ops.all_users(self.session,include_groups=True)
            self.assertEqual(actual[0]['Number'],'100')
            self.assertNotIn('Groups',actual[0])

    def test_department_move_validates_and_readbacks_one_standard_user(self):
        self.groups.append({'Id':9,'Name':'Support','Number':'GRP0001'})
        memberships={1:[{'GroupId':5,'Rights':{'RoleName':'users'}}]}
        patches=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':
                patches.append((path,body.copy()))
                memberships[1]=[{'GroupId':body['Groups'][0]['GroupId'],
                                 'Rights':{'RoleName':body['Groups'][0]['Rights']['RoleName']}}]
                return 204,{}
            if path=='/xapi/v1/Users(1)?$expand=Groups($expand=Rights)':
                return 200,{**self.users[0],'Groups':memberships[1]}
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake):
            plan=ops.prepare(self.session,{'action':'bulk-department','ids':[1],'GroupId':9})
            self.assertEqual(plan['preview'][0]['before']['Department'],'DEFAULT')
            self.assertEqual(plan['preview'][0]['after']['Department'],'Support')
            self.assertEqual(patches,[])
            result=ops.commit(self.session,plan)
            self.assertTrue(result['complete'])
            self.assertEqual(patches,[('/xapi/v1/Users(1)',{
                'Id':1,'Groups':[{'GroupId':9,'Rights':{'RoleName':'users'}}]})])
            self.assertEqual(self.users[0]['FirstName'],'Alice')

    def test_department_move_blocks_multigroup_user(self):
        self.groups.append({'Id':9,'Name':'Support','Number':'GRP0001'})
        def fake(session,path,method='GET',body=None):
            if path=='/xapi/v1/Users(1)?$expand=Groups($expand=Rights)':
                return 200,{'Groups':[{'GroupId':5,'Rights':{'RoleName':'users'}},
                                       {'GroupId':9,'Rights':{'RoleName':'users'}}]}
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake),self.assertRaisesRegex(ops.Problem,'exactly one department'):
            ops.prepare(self.session,{'action':'bulk-department','ids':[1],'GroupId':9})

    def test_department_move_blocks_elevated_roles(self):
        self.groups.append({'Id':9,'Name':'Support','Number':'GRP0001'})
        for role in ('system_owners','system_admins','group_admins','managers',None):
            def fake(session,path,method='GET',body=None):
                if path=='/xapi/v1/Users(1)?$expand=Groups($expand=Rights)':
                    return 200,{'Groups':[{'GroupId':5,'Rights':{'RoleName':role}}]}
                return self.mock_api(session,path,method,body)
            with self.subTest(role=role),patch.object(ops,'_json',side_effect=fake),self.assertRaisesRegex(ops.Problem,'expanded department rights' if role is None else 'standard User role'):
                ops.prepare(self.session,{'action':'bulk-department','ids':[1],'GroupId':9})

    def test_department_move_blocks_invalid_and_existing_group(self):
        self.groups.append({'Id':9,'Name':'Support','Number':'GRP0001'})
        def fake(session,path,method='GET',body=None):
            if path=='/xapi/v1/Users(1)?$expand=Groups($expand=Rights)':
                return 200,{'Groups':[{'GroupId':5,'Rights':{'RoleName':'users'}}]}
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake):
            for group_id in (5,888,True,'9'):
                with self.subTest(group=group_id),self.assertRaises(ops.Problem):
                    ops.prepare(self.session,{'action':'bulk-department','ids':[1],'GroupId':group_id})
            with self.assertRaises(ops.Problem):
                ops.prepare(self.session,{'action':'bulk-department','ids':[1], 'GroupId':9, 'changes':{'EmailAddress':'x@y.com'}})

    def test_department_move_blocks_membership_change_between_review_and_commit(self):
        self.groups.extend([{'Id':9,'Name':'Support','Number':'GRP0001'},
                            {'Id':10,'Name':'Sales','Number':'GRP0002'}])
        memberships={1:[{'GroupId':5,'Rights':{'RoleName':'users'}}]}
        writes=[]
        def fake(session,path,method='GET',body=None):
            if method=='PATCH':writes.append(path);return 204,{}
            if path=='/xapi/v1/Users(1)?$expand=Groups($expand=Rights)':
                return 200,{'Groups':memberships[1]}
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake):
            plan=ops.prepare(self.session,{'action':'bulk-department','ids':[1],'GroupId':9})
            memberships[1]=[{'GroupId':10,'Rights':{'RoleName':'users'}}]
            with self.assertRaisesRegex(ops.Problem,'membership or role changed'):
                ops.commit(self.session,plan)
            self.assertEqual(writes,[])

    def test_department_move_stops_after_unverified_readback(self):
        self.users.append({'Id':2,'Number':'101','FirstName':'Ben','LastName':'Jones','EmailAddress':'b@example.com'})
        self.groups.append({'Id':9,'Name':'Support','Number':'GRP0001'})
        memberships={1:[{'GroupId':5,'Rights':{'RoleName':'users'}}],2:[{'GroupId':5,'Rights':{'RoleName':'users'}}]}
        writes=[]
        def fake(session,path,method='GET',body=None):
            if path.startswith('/xapi/v1/Users(') and method=='PATCH':
                writes.append(path)
                # Simulate 3CX accepting but not applying the department change.
                return 204,{}
            if path.startswith('/xapi/v1/Users(') and method=='GET':
                uid=int(path.split('(',1)[1].split(')')[0]);return 200,{'Groups':memberships[uid]}
            return self.mock_api(session,path,method,body)
        with patch.object(ops,'_json',side_effect=fake):
            plan=ops.prepare(self.session,{'action':'bulk-department','ids':[1,2],'GroupId':9})
            result=ops.commit(self.session,plan)
            self.assertFalse(result['complete'])
            self.assertEqual(result['applied'],0)
            self.assertEqual(writes,['/xapi/v1/Users(1)'])

    def test_unrequested_fields_denied(self):
        for changes in [{'AccessPassword':'abc'},{'Groups':[]},{'BLFs':[]},{}]:
            with self.assertRaises(ops.Problem):ops._clean_changes(changes)

if __name__=='__main__':unittest.main()
