import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import trunk_discovery as t
class TrunkDiscoveryTests(unittest.TestCase):
    def test_projection_excludes_secrets(self):
        r={'Id':1,'AuthID':'secret','AuthPassword':{'Value':'secret'},'Gateway':{'Type':'Provider','Name':'Example','Host':'sip.example.net','OutboundParams':[{'Custom':'secret'}]},'DidNumbers':['00123'],'Groups':[{'GroupId':2,'Name':'Sales','Secret':'secret'}],'RoutingRules':[{'Id':1,'Condition':'ForwardAll','OfficeHoursDestination':{'To':'IVR','Number':'800','Secret':'secret'}}]}
        out=t.project_trunk(r)
        self.assertNotIn('secret',str(out));self.assertEqual(out['DidNumbers'],['00123']);self.assertEqual(out['Gateway']['Host'],'sip.example.net')
    def test_template_projection_excludes_content(self):
        r=t.project_template({'Id':'a','Name':'Example','Content':'secret','Editors':['Voip'],'Countries':['AU'],'AddAllowed':True,'DefaultRegistrarPort':5060})
        self.assertNotIn('Content',r);self.assertEqual(r['DefaultRegistrarPort'],5060)
    def test_pagination_and_fixed_read_paths(self):
        page=[{'Id':str(i),'Editors':['Voip'],'Countries':['AU'],'AddAllowed':True} for i in range(100)]
        with patch.object(t,'_json',side_effect=[(200,{'value':page}),(200,{'value':[{'Id':'100','Editors':['Voip'],'Countries':['AU'],'AddAllowed':True}]})]) as api:
            r=t.collection({},'TrunkTemplates',t.TEMPLATE_FIELDS,t.project_template,str)
            self.assertEqual(r['status'],'ok');self.assertEqual(len(r['rows']),101)
            for args in api.call_args_list:
                self.assertIn('$select=',args.args[1]);self.assertNotIn('Content',args.args[1]);self.assertEqual(len(args.args),2)
    def test_failed_expansion_is_partial_not_empty(self):
        error=HTTPError('https://example.net',400,'bad',{},None)
        with patch.object(t,'_json',side_effect=[error,(200,{'value':[{'Id':1,'Gateway':{'Type':'Provider'}}]})]):
            r=t.collection({},'Trunks',t.TRUNK_FIELDS,t.project_trunk,int,'Groups')
            self.assertEqual(r['status'],'partial');self.assertEqual(len(r['rows']),1);self.assertIsNone(r['rows'][0]['DidNumbers'])
    def test_repeat_id_and_error_not_empty_success(self):
        with patch.object(t,'_json',return_value=(200,{'value':[{'Id':1},{'Id':1}]})):
            self.assertEqual(t.collection({},'Trunks',t.TRUNK_FIELDS,t.project_trunk,int)['status'],'unavailable')
    def test_empty_is_valid(self):
        with patch.object(t,'_json',return_value=(200,{'value':[]})):
            self.assertEqual(t.collection({},'Trunks',t.TRUNK_FIELDS,t.project_trunk,int)['status'],'ok')
    def test_native_template_defaults_are_read_only_and_projected(self):
        template={'Id':'example.pv.xml','Editors':['Voip'],'Countries':['AU'],'AddAllowed':True}
        with patch.object(t,'collection',return_value={'status':'ok','rows':[template]}),patch.object(t,'_json',return_value=(200,{'Gateway':{'Name':'Example','Port':0,'Host':'sip.example.net','Secret':'private'},'AuthPassword':{'Value':'private'}})) as api:
            result=t.template_defaults({'host':'lab.example.net'},'example.pv.xml')
            self.assertEqual(result['defaults']['Gateway']['Port'],0)
            self.assertNotIn('private',str(result))
            self.assertIn('Pbx.InitTrunk',api.call_args.args[1])
            self.assertEqual(len(api.call_args.args),2)
    def test_template_identifier_rejects_path_and_unknown(self):
        from user_operations import Problem
        with patch.object(t,'_json') as api,patch.object(t,'collection',return_value={'status':'ok','rows':[]}):
            for value in ['../secret','x?foo=1','unknown']:
                with self.assertRaises(Problem):t.template_defaults({},value)
            api.assert_not_called()
