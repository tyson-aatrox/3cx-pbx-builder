"""Single manual 3CX login implementation shared by both utility routes.
The caller retains its own independently authenticated application session.
"""
import json
from pbx_transport import parse_base_url, request_bytes


def authenticate(base, username, password, security_code=''):
    parse_base_url(base)  # Validate HTTPS FQDN before any credentials are transmitted.
    if (not isinstance(username, str) or not username or len(username) > 1024
        or not isinstance(password, str) or not password or len(password) > 1024
        or not isinstance(security_code, str) or len(security_code) > 1024):
        raise ValueError('Invalid connection credentials')
    data=json.dumps({'Username':username,'Password':password,
                     'SecurityCode':security_code.strip()}).encode()
    _, raw, _=request_bytes(base+'/webclient/api/Login/GetAccessToken',method='POST',
        headers={'Accept':'application/json','Ngsw-Bypass':'bypass',
                 'Content-Type':'application/json'},data=data,timeout=15,max_bytes=500_000)
    login=json.loads(raw)
    token=(login.get('Token') or {}).get('access_token') if isinstance(login,dict) else None
    if not isinstance(token,str) or len(token)<30:
        raise ValueError('3CX login did not return a usable access token')
    _, _, headers=request_bytes(base+'/xapi/v1/SystemStatus',
        headers={'Authorization':'Bearer '+token,'Accept':'application/json',
                 'Ngsw-Bypass':'bypass'},timeout=15,max_bytes=4_000_000)
    return token,headers.get('X-3CX-Version','Unknown')
