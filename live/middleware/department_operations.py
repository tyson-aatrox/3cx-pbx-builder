"""Narrow trial-only department configuration operations. No deletion."""
import copy
import os
import re
from user_operations import Problem, _json, all_groups, department_timezone_context, pilot_target_host
FIELDS=('Name','TimeZoneId','Hours','BreakTime')
DAYS=('Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')
SCHEDULE_TYPE='SpecificHoursExcludingHolidays'
PROTECTED=('Number','IsDefault','Props','TranscriptionMode','CallUsRequirement','CallUsEnablePhone','CallUsEnableChat','CallUsEnableVideo','ClickToCallId','AllowCallService','Language','PromptSet','CustomPrompt','MusicOnHold','GloballyVisible','CallHandlingMode','CustomOperator','DisableCustomPrompt','OverrideHolidays','OverrideExpiresAt','OfficeRoute','OutOfOfficeRoute','BreakRoute','HolidaysRoute','Members','OfficeHolidays','Rights')
def enabled(session=None):
    host = pilot_target_host()
    return bool(host and os.getenv('PBX_DEPARTMENT_CONFIG_WRITES_ENABLED') == '1' and
                os.getenv('PBX_WRITE_ALLOWED_HOST', '').strip().lower().rstrip('.') == host and
                (session is None or
                 (session.get('host') == host and session.get('base') == 'https://' + host)))
def require_scope(session):
    if not enabled(session):raise Problem(403,'Department configuration writes are disabled for this PBX')
def name_ok(name):
    return isinstance(name,str) and re.fullmatch(r'Lab [A-Za-z0-9][A-Za-z0-9 ._-]{0,79}',name) is not None and name==name.strip()
def check_name(name):
    if not name_ok(name):raise Problem(400,'Sandbox department names must begin with Lab and contain only letters, numbers, spaces, dots, hyphens or underscores')
    return name
def time_value(v):
    if not isinstance(v,str) or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d:00(?:\.0{1,7})?',v):
        raise Problem(400,'Only minute-precision 24-hour times are supported')
    return v[:8]
def schedule(value, previous=None):
    if not isinstance(value,dict) or not {'Type','Periods'}<=set(value) or set(value)-{'Type','Periods','IgnoreHolidays'} or value['Type']!=SCHEDULE_TYPE or value.get('IgnoreHolidays',False) is not False:
        raise Problem(400,'Unsupported schedule type or holiday behaviour')
    rows=value['Periods']
    if not isinstance(rows,list) or len(rows)>70:raise Problem(400,'Invalid schedule periods')
    old=set()
    if isinstance(previous,dict) and isinstance(previous.get('Periods'),list):
        old={(p.get('DayOfWeek'),time_value(p.get('Start')),time_value(p.get('Stop'))) for p in previous['Periods']}
    result=[]; seen=set()
    for p in rows:
        if not isinstance(p,dict) or set(p)!={'DayOfWeek','Start','Stop'} or p['DayOfWeek'] not in DAYS:
            raise Problem(400,'Invalid schedule period')
        day=p['DayOfWeek'];start=time_value(p['Start']);stop=time_value(p['Stop']);k=(day,start,stop)
        if k in seen:raise Problem(400,'Duplicate schedule period')
        if start>=stop and k not in old:raise Problem(400,'New overnight and equal-time periods are not supported')
        seen.add(k);result.append({'DayOfWeek':day,'Start':start,'Stop':stop})
    for day in DAYS:
        periods=sorted((p['Start'],p['Stop']) for p in result if p['DayOfWeek']==day)
        if len(periods)>1 and (any(a>=b for a,b in periods) or any(periods[i][0]<periods[i-1][1] for i in range(1,len(periods)))):
            raise Problem(400,'Overlapping or ambiguous periods on '+day)
    result.sort(key=lambda p:(DAYS.index(p['DayOfWeek']),p['Start'],p['Stop']))
    return {'Type':SCHEDULE_TYPE,'IgnoreHolidays':False,'Periods':result}
def zone_id(value,zones):
    if value is None or value=='':return ''
    if not isinstance(value,str):raise Problem(400,'Invalid time zone')
    match=next((z for z in zones if value in (z.get('Id'),z.get('IanaName'),z.get('WindowsName'))),None)
    if not match:raise Problem(400,'Time zone not in native catalogue')
    return match['Id']
def current_values(row,zones):
    if not isinstance(row,dict) or not all(k in row for k in ('Name','Hours','BreakTime')):
        raise Problem(502,'Incomplete department configuration')
    return {'Name':row['Name'],'TimeZoneId':zone_id(row.get('TimeZoneId'),zones),
            **{k:schedule(row[k],row[k]) for k in ('Hours','BreakTime')}}
def detail(session,gid):
    _,row=_json(session,f'/xapi/v1/Groups({gid})?$expand=Members,OfficeHolidays,Rights')
    if not isinstance(row,dict) or row.get('Id')!=gid or not all(isinstance(row.get(k),list) for k in ('Members','OfficeHolidays','Rights')):
        raise Problem(502,'Unable to retrieve full department preservation baseline')
    return row
def canonical(value):
    if isinstance(value,dict):return {k:canonical(v) for k,v in sorted(value.items()) if not k.startswith('@odata.')}
    if isinstance(value,list):return [canonical(v) for v in value]
    return value
def protected(row):
    result=canonical({k:row[k] for k in PROTECTED if k in row})
    for key in ('Members','OfficeHolidays','Rights'):
        if key in result:result[key]=sorted(result[key],key=repr)
    return result
def allowed_group(row):
    return row.get('IsDefault') is False and name_ok(row.get('Name')) and not str(row.get('Number','')).startswith('_')
def catalogue(session):
    ctx=department_timezone_context(session)
    if not ctx['catalogueLoaded'] or not ctx['timeZones']:raise Problem(502,'Time zone catalogue unavailable')
    return ctx['timeZones']
def unique_name(groups,name,gid=None):
    if any(g.get('Id')!=gid and str(g.get('Name','')).strip().casefold()==name.casefold() for g in groups):
        raise Problem(409,'Department name already exists')
def prepare(session,doc):
    require_scope(session)
    if not isinstance(doc,dict) or set(doc)!={'id','expected','proposed'} or not isinstance(doc['proposed'],dict) or set(doc['proposed'])!=set(FIELDS):
        raise Problem(400,'Invalid department proposal')
    gid=doc['id']
    if gid is not None and (type(gid) is not int or gid<=0):raise Problem(400,'Invalid department ID')
    zones=catalogue(session)
    groups=all_groups(session)
    old=None; guard=None
    if gid is not None:
        row=detail(session,gid)
        if not allowed_group(row):raise Problem(403,'Default and non-Lab departments are protected')
        old=current_values(row,zones);guard=protected(row)
        if current_values(doc['expected'],zones)!=old:raise Problem(409,'Department changed; refresh before reviewing')
    elif doc['expected'] is not None:raise Problem(400,'Unexpected baseline for new department')
    p=doc['proposed']
    proposed={'Name':check_name(p['Name']),'TimeZoneId':zone_id(p['TimeZoneId'],zones),
              **{k:schedule(p[k],old[k] if old else None) for k in ('Hours','BreakTime')}}
    unique_name(groups,proposed['Name'],gid)
    changes={k:copy.deepcopy(v) for k,v in proposed.items() if old is None or old[k]!=v}
    if not changes:raise Problem(400,'No department changes to review')
    return {'id':gid,'before':old,'proposed':proposed,'changes':changes,'guard':guard}
def commit(session,plan):
    require_scope(session)
    gid=plan['id'];zones=catalogue(session)
    unique_name(all_groups(session),plan['proposed']['Name'],gid)
    if gid is not None:
        row=detail(session,gid)
        if not allowed_group(row) or current_values(row,zones)!=plan['before'] or protected(row)!=plan['guard']:
            raise Problem(409,'Department changed since review; refresh and review again')
        status,_=_json(session,f'/xapi/v1/Groups({gid})','PATCH',plan['changes'])
        if status not in (200,204):raise Problem(502,'Unexpected update response; verify manually')
    else:
        # Single create request. No retry and no compensating deletion.
        status,_=_json(session,'/xapi/v1/Groups','POST',plan['changes'])
        if status not in (200,201,204):raise Problem(502,'Unexpected creation response; verify manually')
        matches=[g for g in all_groups(session) if g.get('Name')==plan['proposed']['Name']]
        if len(matches)!=1 or type(matches[0].get('Id')) is not int:
            raise Problem(502,'Creation could not be verified; inspect PBX before retrying')
        gid=matches[0]['Id']
    row=detail(session,gid)
    verified=allowed_group(row) and current_values(row,zones)==plan['proposed']
    if plan['id'] is not None:verified=verified and protected(row)==plan['guard']
    return {'complete':bool(verified),'id':gid,'name':plan['proposed']['Name'],
            'detail':('Verified requested settings and preservation checks' if plan['id'] is not None else 'Verified created department settings') if verified else 'Readback differs; inspect 3CX before retrying'}
