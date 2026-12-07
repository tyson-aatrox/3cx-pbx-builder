"""Read-only, explicitly projected XAPI routing inventory. No raw PBX responses."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from urllib.error import HTTPError
from user_operations import _json, Problem

# Fixed paths only; never accept arbitrary queries or retrieve trunk credentials.
SPECS={
 'trunks':('Trunks','Id,Number,ExternalNumber,EnableInboundCalls,DidNumbers,Gateway','Groups($select=GroupId,Name)', 'Id,Number,ExternalNumber,EnableInboundCalls,DidNumbers'),
 'rules':('InboundRules','Id,RuleName,Data,Condition,CallType,Hours,AlterDestinationDuringOutOfOfficeHours,AlterDestinationDuringHolidays,OfficeHoursDestination,OutOfOfficeHoursDestination,HolidaysDestination','TrunkDN($select=Id,Number,Name,Type)',None),
 'ivrs':('Receptionists','Id,Number,Name,IVRType,Timeout,TimeoutForwardDN,TimeoutForwardType,TimeoutForwardPeerType,InvalidKeyForwardDN,OutOfOfficeRoute,BreakRoute,HolidaysRoute','Forwards($select=Input,ForwardType,ForwardDN,PeerType),Groups($select=GroupId,Name)',None),
 'ringGroups':('RingGroups','Id,Number,Name,RingStrategy,RingTime,ForwardNoAnswer,OutOfOfficeRoute,BreakRoute,HolidaysRoute','Members($select=Number,Name),Groups($select=GroupId,Name)',None),
 'queues':('Queues','Id,Number,Name,PollingStrategy,RingTimeout,MasterTimeout,MaxCallersInQueue,ForwardNoAnswer,OutOfOfficeRoute,BreakRoute,HolidaysRoute','Agents($select=Number,Name),Groups($select=GroupId,Name)',None),
 'departments':('Groups','Id,Number,Name,IsDefault,TimeZoneId,AllowCallService,CallHandlingMode,CurrentGroupHours,OfficeRoute,OutOfOfficeRoute,BreakRoute,HolidaysRoute','',None),
 'users':('Users','Id,Number,FirstName,LastName,VMEnabled,PrimaryGroupId','',None),
 'peers':('Peers','Id,Number,Name,Type','',None),
}
DEST=('To','Number','Name','Type','External')
def pick(obj,keys):
    return {k:obj[k] for k in keys if k in obj} if isinstance(obj,dict) else {}
def clean_dest(v):
    return pick(v,DEST) if isinstance(v,dict) else None
def clean_route(v):
    return {**pick(v,('IsPromptEnabled',)), 'Route':clean_dest(v.get('Route'))} if isinstance(v,dict) else None
def clean(kind,row,fields):
    result=pick(row,fields.split(','))
    for key in ('OfficeHoursDestination','OutOfOfficeHoursDestination','HolidaysDestination','ForwardNoAnswer'):
        if key in result:result[key]=clean_dest(result[key])
    for key in ('OfficeRoute','OutOfOfficeRoute','BreakRoute','HolidaysRoute'):
        if key in result:result[key]=clean_route(result[key])
    if 'Hours' in result:
        h=result['Hours'];result['Hours']={**pick(h,('Type','IgnoreHolidays')),'Periods':[pick(p,('DayOfWeek','Start','Stop')) for p in h.get('Periods',[]) if isinstance(p,dict)]} if isinstance(h,dict) and isinstance(h.get('Periods',[]),list) else None
    if 'Gateway' in result:result['Gateway']=pick(result['Gateway'],('Name',))
    for key,keys in {'Groups':('GroupId','Name'),'Forwards':('Input','ForwardType','ForwardDN','PeerType'),'Members':('Number','Name'),'Agents':('Number','Name')}.items():
        if isinstance(row.get(key),list):result[key]=[pick(v,keys) for v in row[key] if isinstance(v,dict)]
    if isinstance(row.get('TrunkDN'),dict):result['TrunkDN']=pick(row['TrunkDN'],('Id','Number','Name','Type'))
    return result
def fetch_collection(session,kind):
    entity,fields,expand,fallback=SPECS[kind]
    variants=[(fields,expand)]
    if expand:variants.append((fields,''))
    if fallback:variants.append((fallback,''))
    for i,(selection,expansion) in enumerate(variants):
        rows=[];seen=set()
        try:
            for skip in range(0,1000,100):
                path=f'/xapi/v1/{entity}?$top=100&$skip={skip}&$orderby=Id&$select={selection}'
                if expansion:path+='&$expand='+expansion
                _,data=_json(session,path)
                batch=data.get('value') if isinstance(data,dict) else None
                if not isinstance(batch,list) or any(not isinstance(r,dict) or type(r.get('Id')) is not int for r in batch):raise Problem(502,'Invalid collection response')
                for row in batch:
                    if row['Id'] in seen:raise Problem(502,'Repeated records during pagination')
                    seen.add(row['Id'])
                    if kind=='departments' and str(row.get('Name','')).lower().startswith(('_favourites','__favourites','_favorites','__favorites')):continue
                    rows.append(clean(kind,row,selection))
                if len(batch)<100 and not data.get('@odata.nextLink'):break
                if len(batch)<100:raise Problem(502,'Unexpected server pagination; collection incomplete')
            else:return {'status':'partial','rows':rows,'message':'Collection capped at 1000 records'}
            required={'rules':('TrunkDN',),'ivrs':('Forwards','Groups'),'ringGroups':('Members','Groups'),'queues':('Agents','Groups'),'trunks':('Groups','DidNumbers')}.get(kind,())
            missing=any(any(k not in r for k in required) for r in rows)
            return {'status':'partial' if i or missing else 'ok','rows':rows,'message':'Some relationship fields unavailable' if i or missing else ''}
        except HTTPError as e:
            if e.code in (400,404,422) and i+1<len(variants):continue
            return {'status':'unavailable','rows':[],'message':f'3CX HTTP {e.code}'}
        except Exception:
            return {'status':'unavailable','rows':[],'message':'Collection could not be validated'}
    return {'status':'unavailable','rows':[],'message':'No supported projection'}
def fetch_native_dids(session):
    # Same composite identity and navigation property used by the native DID selector.
    rows=[];seen=set();missing=False
    fields=SPECS['rules'][1]
    try:
        for skip in range(0,5000,100):
            path=f'/xapi/v1/DidNumbers?$top=100&$skip={skip}&$orderby=TrunkId,Number&$select=Number,TrunkId,RoutingRule&$expand=RoutingRule'
            _,data=_json(session,path)
            batch=data.get('value') if isinstance(data,dict) else None
            if not isinstance(batch,list) or len(batch)>100:raise ValueError('Invalid DID inventory')
            for r in batch:
                if not isinstance(r,dict) or type(r.get('TrunkId')) is not int or not isinstance(r.get('Number'),str) or not r['Number']:raise ValueError('Invalid DID identity')
                key=(r['TrunkId'],r['Number'])
                if key in seen:raise ValueError('Repeated DID identity')
                seen.add(key)
                out=pick(r,('Number','TrunkId'))
                if 'RoutingRule' not in r or (r['RoutingRule'] is not None and not isinstance(r['RoutingRule'],dict)):
                    missing=True
                elif isinstance(r['RoutingRule'],dict):
                    rule=clean('rules',r['RoutingRule'],fields)
                    if not isinstance(rule.get('OfficeHoursDestination'),dict):missing=True
                    out['RoutingRule']=rule
                else:out['RoutingRule']=None
                rows.append(out)
            if len(batch)<100:
                if data.get('@odata.nextLink'):raise ValueError('Unexpected continuation')
                return {'status':'partial' if missing else 'ok','rows':rows,'message':'Some DID routing relationships unavailable' if missing else ''}
        return {'status':'partial','rows':rows,'message':'DID inventory capped at 5000 records'}
    except HTTPError as e:
        return {'status':'unavailable','rows':[],'message':f'3CX HTTP {e.code}'}
    except Exception:
        return {'status':'unavailable','rows':[],'message':'DID inventory could not be validated'}
def discover(session):
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures={k:pool.submit(fetch_collection,session,k) for k in SPECS}
        native=pool.submit(fetch_native_dids,session)
        collections={k:f.result() for k,f in futures.items()}
        collections['nativeDids']=native.result()
    return {'host':session['host'],'readOnly':True,'capturedAt':datetime.now(timezone.utc).isoformat(),'collections':collections}
