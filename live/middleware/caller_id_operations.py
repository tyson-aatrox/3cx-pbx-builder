"""Caller ID-specific 3CX XAPI operations, isolated from PBX Builder user edits.

Never import this module as a public HTTP server. The existing unified middleware
provides local administrator authentication, PBX session binding and internal keys.
"""
import os
import re
import secrets
import threading
import time

import user_operations

Problem = user_operations.Problem
MAX_BATCH = 25
APPROVAL_TTL = 120
_lock = threading.Lock()
_commit_lock = threading.Lock()
_plans = {}


def _value(u):
    if 'OutboundCallerID' not in u:
        raise Problem(502, 'PBX did not return OutboundCallerID')
    v = u['OutboundCallerID']
    if v is None:
        return ''
    if not isinstance(v, str):
        raise Problem(502, 'Unexpected 3CX caller ID type')
    return v


def _snapshot(u):
    return {
        'Id': u.get('Id'), 'Number': u.get('Number'),
        'FirstName': u.get('FirstName'), 'LastName': u.get('LastName'),
        'EmailAddress': u.get('EmailAddress'),
        'OutboundCallerID': _value(u),
    }


def list_users(session):
    users = []
    for skip in range(0, 10000, 100):
        path = ('/xapi/v1/Users?$top=100&$skip=' + str(skip)
                + '&$select=Id,Number,FirstName,LastName,EmailAddress,OutboundCallerID')
        _, response = user_operations._json(session, path)
        rows = response.get('value') if isinstance(response, dict) else None
        if not isinstance(rows, list):
            raise Problem(502, 'Unexpected 3CX user response')
        for u in rows:
            if not isinstance(u, dict) or type(u.get('Id')) is not int or not isinstance(u.get('Number'), str):
                raise Problem(502, 'Unexpected 3CX user record')
            users.append(_snapshot(u))
        if len(rows) < 100:
            return users
    raise Problem(409, 'Too many extensions to list safely')


def _validate_after(v):
    if not isinstance(v, str) or len(v) > 32:
        raise Problem(400, 'Caller ID must be a string of at most 32 characters')
    if v and not re.fullmatch(r'\+?[0-9]{3,20}', v):
        raise Problem(400, 'Caller ID requires 3–20 digits and optional leading +')
    return v


def prepare(session, request):
    if not isinstance(request, dict) or set(request) != {'edits'}:
        raise Problem(400, 'Expected caller ID edits only')
    edits = request['edits']
    if not isinstance(edits, list) or not 1 <= len(edits) <= MAX_BATCH:
        raise Problem(400, 'Select 1–25 caller ID changes')
    current = {u['Id']: u for u in list_users(session)}
    ids, planned = [], []
    for e in edits:
        if not isinstance(e, dict) or set(e) != {'Id', 'before', 'after'}:
            raise Problem(400, 'Unexpected caller ID edit fields')
        uid = e['Id']
        if type(uid) is not int or uid <= 0 or uid in ids:
            raise Problem(400, 'Invalid or duplicate extension ID')
        ids.append(uid)
        u = current.get(uid)
        if u is None:
            raise Problem(409, 'Extension no longer exists; refresh')
        if not isinstance(e['before'], str) or e['before'] != u['OutboundCallerID']:
            raise Problem(409, 'Caller ID changed since loading; refresh')
        target = _validate_after(e['after'])
        if target == u['OutboundCallerID']:
            raise Problem(400, 'Unchanged extensions cannot be included in a write')
        planned.append({'Id': uid, 'before': u, 'after': target})
    preview = [
        {'Id': p['Id'], 'Number': p['before']['Number'],
         'Name': ' '.join(str(p['before'].get(k) or '') for k in ('FirstName', 'LastName')).strip(),
         'before': p['before']['OutboundCallerID'], 'after': p['after']}
        for p in planned
    ]
    return {'entries': planned, 'preview': preview, 'count': len(planned)}


def _mode():
    mode = os.getenv('CALLER_ID_WRITE_MODE', 'off')
    return mode if mode in ('off', 'demo-single', 'demo-bulk') else 'off'


def write_allowed(session, plan=None):
    mode = _mode()
    target = user_operations.pilot_target_host()
    if (mode == 'off' or not target or session.get('host', '').lower() != target
            or session.get('base', '').rstrip('/') != 'https://' + target):
        return False
    if mode == 'demo-single':
        number = os.getenv('CALLER_ID_TEST_EXTENSION_NUMBER', '')
        return bool(number and re.fullmatch(r'[0-9]{2,5}', number)
                    and (plan is None or
                         len(plan['entries']) == 1 and plan['entries'][0]['before']['Number'] == number))
    return mode == 'demo-bulk' and (plan is None or 1 <= len(plan['entries']) <= MAX_BATCH)


def issue(key, actor, base, plan):
    approval = secrets.token_urlsafe(32)
    with _lock:
        now = time.monotonic()
        for k in list(_plans):
            if _plans[k]['expires'] < now:
                _plans.pop(k, None)
        if len(_plans) >= 1000:
            raise Problem(503, 'Too many pending approvals')
        _plans[approval] = {'key': key, 'actor': actor, 'base': base,
                            'expires': now + APPROVAL_TTL, 'plan': plan}
    return approval


def consume(approval, key, actor, base):
    if not isinstance(approval, str) or len(approval) < 32:
        raise Problem(400, 'Valid approval token required')
    with _lock:
        entry = _plans.pop(approval, None)  # one use even when invalid or failed
    if not entry or entry['key'] != key or entry['actor'] != actor or entry['base'] != base or entry['expires'] < time.monotonic():
        raise Problem(409, 'Approval expired or session/PBX changed; review again')
    return entry['plan']


def commit(session, plan):
    with _commit_lock:
        return _commit_serial(session, plan)


def _commit_serial(session, plan):
    if not write_allowed(session, plan):
        raise Problem(403, 'Caller ID writes are disabled for this PBX or batch')
    # Check the whole batch against the complete reviewed snapshot before any write.
    current = {u['Id']: u for u in list_users(session)}
    for e in plan['entries']:
        if current.get(e['Id']) != e['before']:
            raise Problem(409, 'PBX extension details changed since review; no writes attempted')
    results = []
    for e in plan['entries']:
        uid, before, after = e['Id'], e['before'], e['after']
        number = before['Number']
        try:
            # Repeat per-extension preflight to minimise concurrent edit races.
            latest = {u['Id']: u for u in list_users(session)}.get(uid)
            if latest != before:
                raise Problem(409, 'Extension changed during batch')
            # Only the approved caller ID field may be sent. No full object PATCH.
            code, _ = user_operations._json(session, f'/xapi/v1/Users({uid})', 'PATCH',
                                             {'OutboundCallerID': after})
            readback = next((u for u in list_users(session) if u['Id'] == uid), None)
            expected = dict(before, OutboundCallerID=after)
            verified = readback == expected
            results.append({'Id': uid, 'Number': number, 'ok': verified, 'httpStatus': code,
                            'detail': 'Verified in 3CX' if verified else 'Read-back differs; inspect PBX before retrying'})
            if not verified:
                break
        except Exception as exc:  # Unknown outcome: fail closed, never retry.
            results.append({'Id': uid, 'Number': number, 'ok': False,
                            'httpStatus': getattr(exc, 'code', getattr(exc, 'status', 502)),
                            'detail': 'Result uncertain; inspect PBX before retrying'})
            break
    return {'requested': len(plan['entries']), 'attempted': len(results),
            'verified': sum(1 for r in results if r['ok']),
            'complete': len(results) == len(plan['entries']) and all(r['ok'] for r in results),
            'results': results}
