import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import call_flow_discovery as cf
class DiscoveryTests(unittest.TestCase):
    def test_projection_excludes_secrets(self):
        row={'Id':1,'Number':'10000','Gateway':{'Name':'Lab trunk','Secret':'excluded'},'AuthPassword':'excluded','Groups':[{'GroupId':3,'Name':'Lab','Rights':'excluded'}],'DidNumbers':['123']}
        with patch.object(cf,'_json',return_value=(200,{'value':[row]})) as request:
            result=cf.fetch_collection({},'trunks')
        self.assertEqual(result['status'],'ok')
        self.assertEqual(result['rows'],[{'Id':1,'Number':'10000','Gateway':{'Name':'Lab trunk'},'Groups':[{'GroupId':3,'Name':'Lab'}],'DidNumbers':['123']}])
        self.assertNotIn('AuthPassword',request.call_args.args[1])
        self.assertEqual(len(request.call_args.args),2)
    def test_unavailable_not_empty_success(self):
        with patch.object(cf,'_json',side_effect=HTTPError('https://example.invalid',403,'Denied',{},None)):
            self.assertEqual(cf.fetch_collection({},'queues')['status'],'unavailable')
    def test_empty_collection(self):
        with patch.object(cf,'_json',return_value=(200,{'value':[]})):
            self.assertEqual(cf.fetch_collection({},'queues'),{'status':'ok','rows':[],'message':''})
    def test_missing_relationship_partial(self):
        with patch.object(cf,'_json',return_value=(200,{'value':[{'Id':1,'Number':'800'}]})):
            self.assertEqual(cf.fetch_collection({},'ivrs')['status'],'partial')
    def test_expand_fallback(self):
        with patch.object(cf,'_json',side_effect=[HTTPError('https://example.invalid',400,'Unsupported',{},None),(200,{'value':[{'Id':1,'Name':'Queue'}]})]):
            self.assertEqual(cf.fetch_collection({},'queues')['status'],'partial')
    def test_duplicate_pagination_rejected(self):
        with patch.object(cf,'_json',return_value=(200,{'value':[{'Id':1},{'Id':1}]})):
            self.assertEqual(cf.fetch_collection({},'users')['status'],'unavailable')
    def test_nested_projection(self):
        row={'Id':1,'OfficeRoute':{'Route':{'To':'Queue','Number':'800','Extra':'excluded'},'Prompt':'excluded'}}
        self.assertEqual(cf.clean('departments',row,'Id,OfficeRoute'),{'Id':1,'OfficeRoute':{'Route':{'To':'Queue','Number':'800'}}})
    def test_read_only_aggregate(self):
        with patch.object(cf,'fetch_collection',return_value={'status':'ok','rows':[],'message':''}) as fetch,patch.object(cf,'fetch_native_dids',return_value={'status':'ok','rows':[],'message':''}):
            result=cf.discover({'host':'lab.example'})
        self.assertTrue(result['readOnly']);self.assertEqual(fetch.call_count,len(cf.SPECS))
    def test_native_did_projection_and_composite_keys(self):
        row={'Number':'00123','TrunkId':1,'Private':'secret','RoutingRule':{'Id':3,'CustomData':'secret','OfficeHoursDestination':{'To':'Extension','Number':'GRP0001','Type':'Group','Private':'secret'}}}
        with patch.object(cf,'_json',return_value=(200,{'value':[row,{**row,'TrunkId':2,'RoutingRule':None}]})) as api:
            r=cf.fetch_native_dids({})
        self.assertEqual(r['status'],'ok')
        self.assertEqual(len(r['rows']),2)
        self.assertNotIn('secret',str(r))
        self.assertEqual(r['rows'][1]['RoutingRule'],None)
        self.assertIn('$expand=RoutingRule',api.call_args.args[1])
        self.assertEqual(len(api.call_args.args),2)
    def test_native_missing_expansion_partial(self):
        with patch.object(cf,'_json',return_value=(200,{'value':[{'Number':'123','TrunkId':1}]})):
            self.assertEqual(cf.fetch_native_dids({})['status'],'partial')
    def test_native_duplicate_key_rejected(self):
        row={'Number':'123','TrunkId':1,'RoutingRule':None}
        with patch.object(cf,'_json',return_value=(200,{'value':[row,row]})):
            self.assertEqual(cf.fetch_native_dids({})['status'],'unavailable')
