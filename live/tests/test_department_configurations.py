import unittest
from unittest.mock import patch
import user_operations as ops

class DepartmentConfigurationTests(unittest.TestCase):
    def test_native_schedule_preserved(self):
        group={'Id':5,'Name':'Lab Sales','TimeZoneId':'native-id','Hours':{'Type':'SpecificHours','Periods':[{'DayOfWeek':'Monday','Start':'09:00:00','Stop':'17:00:00'}]},'BreakTime':None,'Other':'excluded'}
        with patch.object(ops,'_json',return_value=(200,{'value':[group]})) as request:
            result=ops.department_configurations({})
        self.assertEqual(result,[{k:v for k,v in group.items() if k!='Other'}])
        self.assertIn('TimeZoneId,Hours,BreakTime',request.call_args.args[1])
    def test_invalid_response(self):
        with patch.object(ops,'_json',return_value=(200,{'value':None})):
            with self.assertRaises(ops.Problem):ops.department_configurations({})

    def test_timezone_context(self):
        with patch.object(ops,'_json',side_effect=[(200,{'TimeZoneId':'Australia/Perth'}),(200,{'value':[{'Id':'42','Name':'Perth','IanaName':'Australia/Perth','Other':'excluded'}]})]):
            result=ops.department_timezone_context({})
        self.assertTrue(result['globalLoaded'])
        self.assertTrue(result['catalogueLoaded'])
        self.assertEqual(result['globalTimeZoneId'],'Australia/Perth')
        self.assertEqual(result['timeZones'],[{'Id':'42','Name':'Perth','IanaName':'Australia/Perth'}])

    def test_missing_timezone_context(self):
        with patch.object(ops,'_json',return_value=(200,{})):
            result=ops.department_timezone_context({})
        self.assertFalse(result['globalLoaded'])
        self.assertFalse(result['catalogueLoaded'])
