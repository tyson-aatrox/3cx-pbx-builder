"""GET-only trunk inventory and template catalogue. Never select existing credentials or template contents."""
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from user_operations import _json
from call_flow_discovery import fetch_collection

TRUNK_FIELDS='Id,Number,ExternalNumber,IsOnline,SimultaneousCalls,EnableInboundCalls,EnableOutboundCalls,DidNumbers,Gateway,UseSeparateAuthId,TransportRestriction,IPRestriction'
GATEWAY_FIELDS=('Name','Host','Port','ProxyHost','ProxyPort','RequireRegistrationFor','TemplateFilename','Type')
TEMPLATE_FIELDS='Id,Name,Countries,AddAllowed,TemplateType,Editors,DefaultRegistrarPort,DefaultProxyPort'
def scalar(value):
    return value if value is None or type(value) in (str,int,bool) else None
def pick(row,fields):
    return {k:scalar(row[k]) for k in fields if k in row} if isinstance(row,dict) else {}
def strings(v):
    return [x for x in v if isinstance(x,str)] if isinstance(v,list) else None
def project_trunk(row):
    out=pick(row,TRUNK_FIELDS.split(','))
    out['Gateway']=pick(row.get('Gateway'),GATEWAY_FIELDS)
    out['DidNumbers']=strings(row.get('DidNumbers'))
    out['Groups']=[pick(g,('GroupId','Name')) for g in row['Groups'] if isinstance(g,dict)] if isinstance(row.get('Groups'),list) else None
    out['RoutingRules']=[{**pick(r,('Id','RuleName','Condition','Data')), 'OfficeHoursDestination':pick(r.get('OfficeHoursDestination'),('To','Number','Name','Type','External'))} for r in row['RoutingRules'] if isinstance(r,dict)] if isinstance(row.get('RoutingRules'),list) else None
    return out
def project_template(row):
    return {**pick(row,TEMPLATE_FIELDS.split(',')), 'Countries':strings(row.get('Countries')), 'Editors':row.get('Editors') if isinstance(row.get('Editors'),list) and all(type(x) in (str,int) for x in row['Editors']) else None}
def collection(session,entity,fields,project,id_type,expand=''):
    variants=[expand,''] if expand else ['']
    for variant in variants:
        rows=[];seen=set()
        try:
            for skip in range(0,2000,100):
                path=f'/xapi/v1/{entity}?$top=100&$skip={skip}&$orderby=Id&$select={fields}'
                if variant:path+='&$expand='+variant
                _,data=_json(session,path)
                batch=data.get('value') if isinstance(data,dict) else None
                if not isinstance(batch,list) or len(batch)>100:raise ValueError('Invalid collection')
                for row in batch:
                    if not isinstance(row,dict) or type(row.get('Id')) is not id_type or not row['Id'] or row['Id'] in seen:raise ValueError('Invalid or repeated ID')
                    seen.add(row['Id']);rows.append(project(row))
                if len(batch)<100:
                    if data.get('@odata.nextLink'):raise ValueError('Unexpected continuation')
                    partial=bool(expand and not variant)
                    if entity=='Trunks':partial=partial or any(r['Groups'] is None or r['RoutingRules'] is None or r['DidNumbers'] is None or not r['Gateway'] for r in rows)
                    if entity=='TrunkTemplates':partial=partial or any(r.get('Editors') is None or r.get('Countries') is None or 'AddAllowed' not in r for r in rows)
                    return {'status':'partial' if partial else 'ok','rows':rows,'message':'Some configuration fields unavailable' if partial else ''}
            return {'status':'partial','rows':rows,'message':'Collection capped at 2000 records'}
        except HTTPError as e:
            if variant and e.code in (400,404,422):continue
            return {'status':'unavailable','rows':[],'message':f'3CX HTTP {e.code}'}
        except Exception:
            return {'status':'unavailable','rows':[],'message':'Collection could not be validated'}
    return {'status':'unavailable','rows':[],'message':'No supported projection'}
def discover(session):
    with ThreadPoolExecutor(max_workers=4) as pool:
        trunks=pool.submit(collection,session,'Trunks',TRUNK_FIELDS,project_trunk,int,'Groups($select=GroupId,Name),RoutingRules($select=Id,RuleName,Condition,Data,OfficeHoursDestination)')
        templates=pool.submit(collection,session,'TrunkTemplates',TEMPLATE_FIELDS,project_template,str)
        groups=pool.submit(fetch_collection,session,'departments')
        peers=pool.submit(fetch_collection,session,'peers')
        users=pool.submit(fetch_collection,session,'users')
        return {'host':session['host'],'readOnly':True,'trunks':trunks.result(),'templates':templates.result(),'departments':groups.result(),'destinations':peers.result(),'users':users.result()}

def template_defaults(session,template):
    """Native read-only InitTrunk function, with verified catalogue ID and projected output."""
    from urllib.parse import quote
    from user_operations import Problem
    import re
    if not isinstance(template,str) or not re.fullmatch(r'[A-Za-z0-9 _().+@-]{1,200}',template) or '..' in template:
        raise Problem(400,'Invalid provider template identifier')
    catalog=collection(session,'TrunkTemplates',TEMPLATE_FIELDS,project_template,str)
    if catalog['status']!='ok':
        raise Problem(502,'Provider catalogue unavailable')
    match=next((r for r in catalog['rows'] if r['Id']==template and r.get('AddAllowed') is True and any(x in ('Voip',1) for x in r.get('Editors') or [])),None)
    if not match:
        raise Problem(400,'Provider template is not available for VoIP creation')
    _,data=_json(session,"/xapi/v1/Trunks/Pbx.InitTrunk(template="+quote("'"+template+"'",safe='')+")")
    if not isinstance(data,dict) or not isinstance(data.get('Gateway'),dict):
        raise Problem(502,'Invalid provider defaults')
    # No AuthID/AuthPassword, template Content or advanced gateway parameters leave middleware.
    return {'host':session['host'],'readOnly':True,'template':template,'defaults':project_trunk(data)}
