"""Validated HTTPS transport reused from Holiday Manager middleware.
Strict FQDN/DNS pinning and redirect rejection; no arbitrary browser proxy.
"""
"""Staged 3CX Holiday write service. Disabled by default; production is administrator-authorised.

Imported by Central Middleware's handler. Never expose it directly to the Internet.
Does not store PBX tokens or 1Password secrets in audit records.
"""
import datetime as dt
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import fcntl
import contextlib
import time
import urllib.error
import urllib.request
import urllib.parse
import http.client
import ipaddress
import io
import re
import socket
import ssl

# Strict destination validation and HTTPS transport. No PBX hostname allowlist.
class PBXDestinationError(ValueError):
    """Blocked/invalid PBX destination; safe to display without credentials."""


def validate_host_name(host):
    if not isinstance(host, str) or len(host) > 253 or not host:
        raise PBXDestinationError('A public PBX DNS hostname is required')
    if host != host.strip() or host.endswith('.') or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-' for c in host):
        raise PBXDestinationError('Invalid PBX DNS hostname')
    labels = host.split('.')
    if (len(labels) < 2 or any(not 1 <= len(s) <= 63 or not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?', s) for s in labels)):
        raise PBXDestinationError('Invalid PBX DNS hostname')
    hostname = host.lower()
    if (re.fullmatch(r'[0-9.]+', hostname) or
        hostname.endswith(('.localhost','.local','.internal','.test','.invalid','.example','.home.arpa'))):
        raise PBXDestinationError('Non-public PBX destinations are not permitted')
    return hostname


def parse_base_url(base):
    if not isinstance(base, str) or len(base) > 350:
        raise PBXDestinationError('Invalid PBX URL')
    try:
        parsed=urllib.parse.urlsplit(base)
        if (parsed.scheme != 'https' or not parsed.netloc or parsed.username is not None
                or parsed.password is not None or parsed.path not in ('','/') or parsed.query
                or parsed.fragment):
            raise PBXDestinationError('PBX must use an HTTPS base URL')
        host=validate_host_name(parsed.hostname)
        port=parsed.port or 443
        if not 1 <= port <= 65535:
            raise PBXDestinationError('Invalid PBX port')
        canonical='https://'+host+(f':{port}' if port!=443 else '')
        if base.rstrip('/') != canonical:
            raise PBXDestinationError('PBX URL must be a canonical HTTPS address')
        return host,port
    except (ValueError, AttributeError) as exc:
        if isinstance(exc, PBXDestinationError):raise
        raise PBXDestinationError('Invalid PBX URL') from None


def _resolve_public_addresses(host, port):
    try:
        answers=socket.getaddrinfo(host,port,type=socket.SOCK_STREAM)
    except OSError as exc:
        raise PBXDestinationError('PBX DNS lookup failed') from exc
    candidates=[]
    for family, _, _, _, sockaddr in answers:
        if family not in (socket.AF_INET,socket.AF_INET6):
            continue
        ip=ipaddress.ip_address(sockaddr[0])
        # is_global excludes localhost, link-local, RFC1918, metadata, CGNAT,
        # multicast, documentation, reserved and IPv4-mapped private ranges.
        if not ip.is_global:
            raise PBXDestinationError('PBX DNS resolves to a non-public address')
        if str(ip) not in candidates:
            candidates.append(str(ip))
    if not candidates:
        raise PBXDestinationError('PBX has no permitted DNS addresses')
    return candidates


class _VerifiedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, port, addresses, timeout):
        super().__init__(host,port=port,timeout=timeout,context=ssl.create_default_context())
        self._verified_addresses=addresses

    def connect(self):
        last_error=None
        for ip in self._verified_addresses:
            try:
                sock=socket.create_connection((ip,self.port),self.timeout,source_address=self.source_address)
                try:
                    # TLS SNI and certificate validation MUST use the original FQDN.
                    self.sock=self._context.wrap_socket(sock,server_hostname=self.host)
                except BaseException:
                    sock.close()
                    raise
                return
            except (OSError,ssl.SSLError) as exc:
                last_error=exc
        raise last_error if last_error else OSError('Unable to connect to PBX')


def request_bytes(url, method='GET', headers=None, data=None, timeout=20, max_bytes=1_000_000):
    """Return (HTTP status, bytes, headers), raising HTTPError for non-2xx.

    A new DNS validation and pinned connection is created for every request,
    including prepare, commit and read-back. An HTTP 30x is an error; it is
    never followed or sent the PBX bearer token.
    """
    if not isinstance(url,str) or len(url)>2048:
        raise PBXDestinationError('Invalid PBX request URL')
    parsed=urllib.parse.urlsplit(url)
    if parsed.scheme!='https':
        raise PBXDestinationError('PBX requests require HTTPS')
    base='https://'+parsed.netloc
    host,port=parse_base_url(base)
    decoded_path=urllib.parse.unquote(parsed.path)
    if ('..' in decoded_path.split('/') or '\\' in decoded_path or parsed.fragment or not (parsed.path == '/webclient/api/Login/GetAccessToken'
            or parsed.path.startswith('/xapi/v1/'))):
        raise PBXDestinationError('Request outside permitted 3CX API paths')
    if not isinstance(method,str) or method not in ('GET','POST','PATCH','DELETE'):
        raise PBXDestinationError('Unsupported PBX request method')
    if data is not None and not isinstance(data,bytes):
        raise PBXDestinationError('PBX payload must be bytes')
    addresses=_resolve_public_addresses(host,port)
    connection=_VerifiedHTTPSConnection(host,port,addresses,timeout)
    path=parsed.path+(('?'+parsed.query) if parsed.query else '')
    request_headers=dict(headers or {})
    request_headers['Connection']='close'
    try:
        connection.request(method,path,body=data,headers=request_headers)
        response=connection.getresponse()
        content=response.read(max_bytes+1)
        if len(content)>max_bytes:
            raise PBXDestinationError('PBX response exceeds size limit')
        status=response.status
        result_headers=response.headers
        if not 200<=status<300:
            raise urllib.error.HTTPError(url,status,response.reason,result_headers,io.BytesIO(content))
        return status,content,result_headers
    finally:
        connection.close()




