import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
const generation = /^\.venv-g-[a-f0-9]{24}$/;
export type EnvPointer = { active: string; pending?: string; packages?: string[] };
function valid(raw: unknown): raw is EnvPointer {
  if (!raw || typeof raw !== "object") return false;
  const o = raw as Partial<EnvPointer>, n = o.packages;
  return typeof o.active === "string" && (o.active === ".venv" || generation.test(o.active))
      && (o.pending === undefined || (typeof o.pending === "string" && generation.test(o.pending) && o.pending !== o.active))
      && (n === undefined || (Array.isArray(n) && n.length <= 8 && n.every(k=>typeof k === "string" && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(k))))
      && ((o.pending !== undefined) === (n !== undefined));
}
export function readEnvPointer(dir: string): EnvPointer {
  const p=join(dir,".lh-env.json");
  if (!fs.existsSync(p)) return { active: ".venv" };
  const st=fs.lstatSync(p);
  if (!st.isFile() || st.size>2048) throw new Error("Invalid marimo environment pointer");
  const v: unknown=JSON.parse(fs.readFileSync(p,"utf8"));
  if (!valid(v)) throw new Error("Invalid marimo environment pointer");
  return v;
}
export function writeEnvPointer(dir:string,v:EnvPointer) {
  if (!valid(v)) throw new Error("Invalid marimo environment pointer");
  const tmp=join(dir,`.lh-env-${randomUUID()}.tmp`);
  try {fs.writeFileSync(tmp,JSON.stringify(v),{flag:"wx",mode:0o600,flush:true});fs.renameSync(tmp,join(dir,".lh-env.json"));}
  finally {fs.rmSync(tmp,{force:true});}
}
export function envPython(dir:string,name:string) {return join(dir,name,process.platform==="win32"?"Scripts/python.exe":"bin/python");}
const allowed=/^(?:PATH|PATHEXT|SYSTEMROOT|COMSPEC|SYSTEMDRIVE|WINDIR|HOMEDRIVE|HOMEPATH|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LANGUAGE|LC_\w+|TZ|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|SSL_CERT_FILE|SSL_CERT_DIR|PIP_CERT|REQUESTS_CA_BUNDLE|MPLCONFIGDIR|XDG_CACHE_HOME|XDG_CONFIG_HOME|UV_CACHE_DIR|PIP_CACHE_DIR|UV_OFFLINE|UV_PYTHON_INSTALL_DIR|UV_PYTHON_DOWNLOADS|PIP_NO_INDEX)$/i;
export function childEnvironment(base:NodeJS.ProcessEnv, installer=false):NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(base).filter(([k,v])=>{
    if (!v) return false;
    if (allowed.test(k)) return true;
    if (!installer) return false;
    if (/^NO_PROXY$/i.test(k)) return true;
    if (!/^(?:HTTPS?_PROXY|PIP_PROXY)$/i.test(k)) return false;
    try {const u=new URL(v);return ["http:","https:"].includes(u.protocol)&&!u.password&&!u.username;} catch {return false;}
  }));
}
