import copy
import os
import unittest
from unittest.mock import patch
import department_operations as ops
HOST={'host':'pilot-pbx.example.com','base':'https://pilot-pbx.example.com'}
FLAGS={'PBX_DEPARTMENT_CONFIG_WRITES_ENABLED':'1','PBX_PILOT_ALLOWED_HOSTS':'pilot-pbx.example.com','PBX_WRITE_ALLOWED_HOST':'pilot-pbx.example.com'}
ZONES=[{'Id':'42','Name':'Perth','IanaName':'Australia/Perth'}]
def schedule(*periods):
    return {'Type':ops.SCHEDULE_TYPE,'IgnoreHolidays':False,'Periods':list(periods)}
def period(start='09:00:00',stop='17:00:00'):
    return {'DayOfWeek':'Monday','Start':start,'Stop':stop}
def group():
    return {'Id':7,'Number':'GRP0007','IsDefault':False,'Name':'Lab Sales','TimeZoneId':'','Hours':schedule(period()),'BreakTime':schedule(),'Members':[],'OfficeHolidays':[],'Rights':[],'Language':'en'}
class DepartmentWrites(unittest.TestCase):
    def setUp(self):
        self.env=patch.dict(os.environ,FLAGS);self.env.start();self.addCleanup(self.env.stop)
    def test_exact_host_and_flag(self):
        self.assertTrue(ops.enabled(HOST))
        self.assertFalse(ops.enabled({'host':'other','base':'https://other'}))
        self.assertFalse(ops.enabled({**HOST,'base':HOST['base']+':8443'}))
        with patch.dict(os.environ,{'PBX_DEPARTMENT_CONFIG_WRITES_ENABLED':'0'}):
            self.assertFalse(ops.enabled(HOST))
    def test_schedule_normalization(self):
        self.assertEqual(ops.schedule(schedule(period('09:00:00.0000000','17:00:00.0000000'))),schedule(period()))
    def test_equal_time_preservation(self):
        old=schedule(period('00:00:00','00:00:00'))
        self.assertEqual(ops.schedule(old,old),old)
        with self.assertRaises(ops.Problem):ops.schedule(old)
    def test_overlap(self):
        with self.assertRaises(ops.Problem):ops.schedule(schedule(period(),period('12:00:00','18:00:00')))
    def test_invalid_zone(self):
        self.assertEqual(ops.zone_id('Australia/Perth',ZONES),'42')
        with self.assertRaises(ops.Problem):ops.zone_id('unknown',ZONES)
    def test_unknown_fields(self):
        with self.assertRaises(ops.Problem):ops.schedule({**schedule(),'Other':True})
    def test_default_protection(self):
        self.assertFalse(ops.allowed_group({**group(),'IsDefault':True}))
        self.assertFalse(ops.allowed_group({**group(),'Name':'Production'}))
    def test_prepare_patch_and_verify(self):
        old=group();after={**old,'Name':'Lab Sales Updated'}
        with patch.object(ops,'catalogue',return_value=ZONES),patch.object(ops,'all_groups',return_value=[old]),patch.object(ops,'detail',side_effect=[old,old,after]),patch.object(ops,'_json',return_value=(204,{})) as request:
            p=ops.prepare(HOST,{'id':7,'expected':old,'proposed':{k:after[k] for k in ops.FIELDS}})
            self.assertEqual(p['changes'],{'Name':'Lab Sales Updated'})
            self.assertTrue(ops.commit(HOST,p)['complete'])
            request.assert_called_once_with(HOST,'/xapi/v1/Groups(7)','PATCH',{'Name':'Lab Sales Updated'})
    def test_stale_prepare(self):
        old=group()
        with patch.object(ops,'catalogue',return_value=ZONES),patch.object(ops,'all_groups',return_value=[old]),patch.object(ops,'detail',return_value=old):
            with self.assertRaises(ops.Problem):ops.prepare(HOST,{'id':7,'expected':{**old,'Name':'Lab stale'},'proposed':{k:old[k] for k in ops.FIELDS}})
    def test_stale_guard(self):
        old=group();after={**old,'Name':'Lab New'}
        with patch.object(ops,'catalogue',return_value=ZONES),patch.object(ops,'all_groups',return_value=[old]),patch.object(ops,'detail',side_effect=[old,{**old,'Members':[{'Id':9}]}]),patch.object(ops,'_json') as request:
            p=ops.prepare(HOST,{'id':7,'expected':old,'proposed':{k:after[k] for k in ops.FIELDS}})
            with self.assertRaises(ops.Problem):ops.commit(HOST,p)
            request.assert_not_called()
    def test_create_and_duplicate(self):
        new={**group(),'Name':'Lab Preview85'}
        proposed={k:new[k] for k in ops.FIELDS}
        with patch.object(ops,'catalogue',return_value=ZONES),patch.object(ops,'all_groups',side_effect=[[],[],[new]]),patch.object(ops,'detail',return_value=new),patch.object(ops,'_json',return_value=(201,{})) as request:
            p=ops.prepare(HOST,{'id':None,'expected':None,'proposed':proposed})
            self.assertTrue(ops.commit(HOST,p)['complete'])
            request.assert_called_once_with(HOST,'/xapi/v1/Groups','POST',proposed)
        with patch.object(ops,'catalogue',return_value=ZONES),patch.object(ops,'all_groups',return_value=[new]):
            with self.assertRaises(ops.Problem):ops.prepare(HOST,{'id':None,'expected':None,'proposed':proposed})
    def test_readback_preservation_failure(self):
        old=group();after={**old,'Name':'Lab Changed'}
        with patch.object(ops,'catalogue',return_value=ZONES),patch.object(ops,'all_groups',return_value=[old]),patch.object(ops,'detail',side_effect=[old,old,{**after,'OfficeHolidays':[{'Id':2}]}]),patch.object(ops,'_json',return_value=(204,{})):
            p=ops.prepare(HOST,{'id':7,'expected':old,'proposed':{k:after[k] for k in ops.FIELDS}})
            self.assertFalse(ops.commit(HOST,p)['complete'])
    def test_disabled_prepare_no_network(self):
        with patch.dict(os.environ,{'PBX_DEPARTMENT_CONFIG_WRITES_ENABLED':'0'}),patch.object(ops,'_json') as req:
            with self.assertRaises(ops.Problem):ops.prepare(HOST,{})
            req.assert_not_called()
    def test_no_new_full_day(self):
        with self.assertRaises(ops.Problem):ops.schedule(schedule(period('00:00:00','00:00:00')))
    def test_protected_snapshot_order(self):
        a={**group(),'Members':[{'Id':1},{'Id':2}]};b={**a,'Members':list(reversed(a['Members']))}
        self.assertEqual(ops.protected(a),ops.protected(b))
        self.assertNotEqual(ops.protected({**a,'OfficeRoute':{'Destinations':[1,2]}}),ops.protected({**a,'OfficeRoute':{'Destinations':[2,1]}}))
