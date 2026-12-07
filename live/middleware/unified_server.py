"""Aatrox Central XAPI Middleware pilot.

This process serves both existing API contracts behind separate per-utility
internal keys, using one validated manual 3CX login implementation.

Sessions intentionally remain partitioned (Holiday cookie vs PBX Builder local
login) until permission and identity migration has been tested; no shared token
across users or applications.
"""
import http.server
import os
import urllib.parse
import central_legacy
import pbx_server

PBX_PREFIXES=('/auth/','/api/live/','/auth/users/')
PBX_EXACT={'/login','/admin/users'}
PILOT_BLOCKED_WRITES={'/api/live/commit','/api/live/department/commit','/v1/holiday-write-prepare',
    '/v1/holiday-write-commit','/v1/prompt-upload'}

class UnifiedHandler(pbx_server.Handler,central_legacy.Handler):
    def _route(self):
        path=urllib.parse.urlsplit(self.path).path
        # Holiday mutations stay hard locked. PBX commit is only routed if
        # the narrow pilot window is enabled; pbx_server additionally verifies
        # authenticated operator, PBX binding, approval and exact edit scope.
        if path in PILOT_BLOCKED_WRITES:
            if (path == '/api/live/commit' and pbx_server.pilot_write_window_open()) or (path == '/api/live/department/commit' and pbx_server.department_operations.enabled()):
                pass
            elif path.startswith('/api/live/'):
                return pbx_server.Handler.reply(self,403,{'error':'Shared middleware pilot writes are disabled'})
            else:
                return central_legacy.response(self,403,{'error':'Holiday writes are disabled in the shared pilot'})
        if path=='/health':
            return central_legacy.response(self,200,{'status':'ok',
                'version':'shared-pilot.user-preview.9.3c1a',
                'writesEnabled':pbx_server.pilot_write_window_open(),
                'writeScope':('allowlisted-demo-user-text-and-phone-edits' if pbx_server.user_operations.phone_write_enabled() else 'allowlisted-demo-user-text-edits') if pbx_server.pilot_user_numbers() else 'single-demo-extension-last-name',
                'phoneWritesEnabled':bool(pbx_server.pilot_write_window_open() and pbx_server.pilot_user_numbers() and pbx_server.user_operations.phone_write_enabled()),
                'departmentWritesEnabled':bool(pbx_server.pilot_write_window_open() and os.getenv('PBX_BULK_DEPARTMENT_WRITE_ENABLED')=='1' and pbx_server.user_operations.pilot_target_host()=='crouchlab.3cx.com.au'),
                'departmentConfigWritesEnabled':pbx_server.department_operations.enabled(),'holidayWritesEnabled':False,'middleware':'unified'})
        if path in PBX_EXACT or any(path.startswith(prefix) for prefix in PBX_PREFIXES):
            return pbx_server.Handler.dispatch(self)
        return central_legacy.Handler.handle_request(self)

    def do_GET(self):return self._route()
    def do_POST(self):return self._route()
    def do_DELETE(self):return self._route()

if __name__=='__main__':
    if (len(central_legacy.API_KEY)<40 or len(pbx_server.INTERNAL_KEY)<40
            or central_legacy.API_KEY==pbx_server.INTERNAL_KEY):
        raise SystemExit('Two distinct internal keys of at least 40 characters required')
    pbx_server.manual_auth.init()
    http.server.ThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','4217'))),UnifiedHandler).serve_forever()
