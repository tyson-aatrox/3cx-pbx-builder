import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {extname,resolve,sep} from 'node:path';

const port=Number(process.env.PORT||4291);
const publicRoot=resolve(process.cwd(),'public');
const middleware=new URL(process.env.LIVE_MIDDLEWARE_URL||'http://middleware:4217');
const publicOrigin=process.env.PUBLIC_ORIGIN;
if (!publicOrigin || !/^https:\/\/[^/]+$/.test(publicOrigin)) throw Error('PUBLIC_ORIGIN must be a canonical https://hostname URL');
const host=new URL(publicOrigin).host;
const secret=readFileSync(process.env.INTERNAL_KEY_FILE||'/run/secrets/internal_key','utf8').trim();
if(secret.length<40)throw Error('Server-to-server key missing or too short');
const mimes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
const writeLockMessage='Restore-backup export is disabled to prevent loss of passwords, BLFs, handset assignments and original archive members.';
const apiPaths=new Set(['/login','/auth/login','/auth/logout','/auth/me','/auth/users',
  '/api/live/connect','/api/live/disconnect','/api/live/status','/api/live/users',
  '/api/live/groups','/api/live/call-flows','/api/live/sip-trunks','/api/live/sip-trunk-template','/api/live/department-configurations','/api/live/department/prepare','/api/live/department/commit','/api/live/prepare','/api/live/commit']);
function deny(res,status,message){const raw=JSON.stringify({error:message});res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(raw)}
const server=http.createServer(async(req,res)=>{
  try {
    const target=new URL(req.url,'http://127.0.0.1');
    const path=target.pathname;
    const isProxied=apiPaths.has(path)||/^\/auth\/users\/[0-9]+\/(?:status|password|role)$/.test(path);
    if(isProxied){
      if(['/api/live/call-flows','/api/live/sip-trunks','/api/live/sip-trunk-template'].includes(path)&&req.method!=='GET')return deny(res,405,'Read-only endpoint');
      if(!['GET','POST'].includes(req.method))return deny(res,405,'Method not allowed');
      if(req.method==='POST' && req.headers.origin!==publicOrigin)return deny(res,403,'Origin does not match configured HTTPS site');
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>25000)return deny(res,413,'Request too large');chunks.push(chunk)}
      const upstream=await fetch(new URL(path+(path==='/api/live/sip-trunk-template'?target.search:''),middleware),{
        method:req.method,redirect:'manual',signal:AbortSignal.timeout(90000),
        headers:{'X-PBX-Internal-Key':secret,'X-Forwarded-Host':host,'Host':host,
          'Origin':req.headers.origin||'', 'Cookie':req.headers.cookie||'',
          'Content-Type':'application/json',
          'X-PBX-Write-Intent':req.headers['x-pbx-write-intent']||''},
        body:req.method==='POST'?Buffer.concat(chunks):undefined
      });
      const bytes=Buffer.from(await upstream.arrayBuffer());
      if(bytes.length>5_000_000)return deny(res,502,'Middleware response too large');
      const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Content-Type':upstream.headers.get('content-type')||'application/json'};
      const cookie=upstream.headers.get('set-cookie');if(cookie)headers['Set-Cookie']=cookie;
      const redirect=upstream.headers.get('location');if(redirect && redirect.startsWith('/'))headers.Location=redirect;
      res.writeHead(upstream.status,headers);res.end(bytes);return;
    }
    if(path==='/api/health'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({status:'healthy',mode:'isolated-dev',version:'0.28.10+shared-pilot.1'}));return}
    if(path==='/api/generate-backup'){return deny(res,409,writeLockMessage)}
    if(path.startsWith('/api/'))return deny(res,404,'Not found');
    if(req.method!=='GET'&&req.method!=='HEAD')return deny(res,405,'Method not allowed');
    const raw=path==='/'?'index.html':decodeURIComponent(path.slice(1));
    const file=resolve(publicRoot,raw);
    if(file!==publicRoot && !file.startsWith(publicRoot+sep))return deny(res,404,'Not found');
    const info=await stat(file);
    if(!info.isFile())return deny(res,404,'Not found');
    const body=await readFile(file);
    res.writeHead(200,{'Content-Type':mimes[extname(file)]||'application/octet-stream',
      'Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"frame-ancestors 'none'"});
    res.end(req.method==='HEAD'?undefined:body);
  }catch(e){console.error('Gateway failure:',e?.name);deny(res,502,'Request could not be completed')}
});
server.listen(port,'0.0.0.0');
