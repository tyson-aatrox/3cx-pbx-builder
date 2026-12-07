import http from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";

const root = join(process.cwd(), "public");
const port = Number(process.env.PORT || 4187);
const appVersion = process.env.APP_VERSION || "0.28.3";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };

const readBody = req => new Promise((resolve, reject) => {
  const chunks=[]; let size=0;
  req.on("data",chunk=>{size+=chunk.length;if(size>10*1024*1024){reject(new Error("Request exceeds 10 MB"));req.destroy();return}chunks.push(chunk)});
  req.on("end",()=>resolve(Buffer.concat(chunks)));
  req.on("error",reject);
});

const run = (command,args) => new Promise((resolve,reject)=>{
  const child=spawn(command,args,{stdio:["ignore","pipe","pipe"]});let stderr="";
  child.stderr.on("data",chunk=>stderr+=chunk);
  child.on("error",reject);
  child.on("close",code=>code===0?resolve():reject(new Error(stderr.trim()||`Generator exited with code ${code}`)));
});

http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
    if(pathname==="/api/health"&&req.method==="GET"){
      res.writeHead(200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
      res.end(JSON.stringify({status:"healthy",name:"3CX PBX Builder",version:appVersion}));
      return;
    }
    if(pathname==="/api/generate-backup"&&req.method==="POST"){
      // Fail closed: the legacy template-based exporter cannot preserve imported
      // credential material, handset assignments, or original archive members.
      res.writeHead(409,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"});
      res.end("Safety lock: 3CX restore-backup export is disabled. The template-based generator does not guarantee preservation of passwords, handset assignments, or original backup files. Use the original native 3CX backup for recovery. A source-archive-preserving exporter and isolated restore validation are required before re-enabling this endpoint.");
      return;
    }

    const relative =
  pathname === "/"
    ? "index.html"
    : pathname.endsWith("/")
      ? `${pathname.slice(1)}index.html`
      : pathname.slice(1);
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) throw new Error("Invalid path");
    const info = await stat(file);
    if (!info.isFile()) throw new Error("Not a file");
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(await readFile(file));
  } catch(error) {
    const status=req.url?.startsWith("/api/")?400:404;
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(status===400?error.message:"Not found");
  }
}).listen(port, "0.0.0.0", () => console.log(`3CX PBX Builder listening on ${port}`));
