import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PluginSettings } from "../src/contract.ts";
import type { MarimoRuntime } from "../src/marimo-server.ts";
import { envPython, readEnvPointer, renameWithRetry } from "../src/runtime/environment.ts";

// Run in the existing real-uv suite: bootstrap only once. Extra distribution
// never comes from PyPI. The shared uv cache supplies the already-installed
// default wheels offline. No test-only resolver or alternate host is injected.
const makeWheel = `
import base64,csv,hashlib,io,sys,zipfile
from pathlib import Path
n,v="lh_fixture_extra","1.0.0"
d=n+"-"+v+".dist-info/"
files={n+".py":b"VALUE=42\\n", d+"WHEEL":b"Wheel-Version: 1.0\\nGenerator: lh-test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n",
       d+"METADATA":b"Metadata-Version: 2.1\\nName: lh-fixture-extra\\nVersion: 1.0.0\\n"}
records=io.StringIO()
w=csv.writer(records,lineterminator="\\n")
for key,data in files.items():
  w.writerow((key,"sha256="+base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("="),str(len(data))))
w.writerow((d+"RECORD","",""))
files[d+"RECORD"]=records.getvalue().encode()
with zipfile.ZipFile(Path(sys.argv[1])/(n+"-"+v+"-py3-none-any.whl"),"w") as z:
  for key,data in files.items(): z.writestr(key,data)
`;

export async function checkStagedWheel(runtime: MarimoRuntime, dir: string, settings: PluginSettings) {
  const pkg = "lh-fixture-extra", wheelhouse = join(dir,"wheelhouse");
  const policy = {...settings, allowedExtraPackages:[pkg]};
  const previous = readEnvPointer(dir);
  assert.equal(previous.pending,undefined);
  fs.mkdirSync(wheelhouse);
  await promisify(execFile)(envPython(dir,previous.active), ["-I","-c",makeWheel,wheelhouse], { timeout:15000, windowsHide:true });
  const cfg = join(dir,"uv.toml");
  fs.writeFileSync(cfg,'find-links = ["./wheelhouse"]\n',{flag:"wx"});
  const before = process.env.UV_OFFLINE;
  process.env.UV_OFFLINE = "1";
  const health = async (url: string) => {
    const r = await fetch(url+"/lh-api/health",{signal:AbortSignal.timeout(5000)});
    assert.equal(r.status,200);
    return await r.json() as {pid:number, packages:string[]};
  };
  try {
    const initial = runtime.status.baseUrl!;
    const initialHealth = await health(initial);
    await runtime.updateSettings(policy);
    const staged = await runtime.installPackages([pkg]);
    const candidate = readEnvPointer(dir);
    assert.equal(staged.baseUrl,initial);
    assert.equal((await health(initial)).pid,initialHealth.pid);
    assert(!staged.installedPackages.includes(pkg));
    assert.deepEqual(candidate.packages,[pkg]);
    assert.equal(candidate.active,previous.active);
    assert.ok(candidate.pending);

    // Real launch failure, not a mock: disable only the *inactive* candidate executable.
    // Old pointer stays in place, previous env starts and serves requests.
    const py = envPython(dir,candidate.pending), held = py + ".test-held";
    renameWithRetry(py,held);
    try {
      await assert.rejects(runtime.restart(policy),/failed to start/i);
      assert.deepEqual(readEnvPointer(dir),candidate);
      assert.equal(runtime.status.phase,"ready");
      assert(!(await health(runtime.status.baseUrl!)).packages.includes(pkg));
    } finally { renameWithRetry(held,py); }

    const adopted = await runtime.restart(policy);
    assert.deepEqual(readEnvPointer(dir),{active:candidate.pending});
    assert.deepEqual(adopted.pendingPackages,[]);
    assert((await health(adopted.baseUrl!)).packages.includes(pkg));
    const cmd = await promisify(execFile)(py,["-I","-c","from lh_fixture_extra import VALUE; print(VALUE)"],
      { timeout:15000, windowsHide:true });
    assert.equal(cmd.stdout.trim(),"42");
  } finally {
    if (before === undefined) delete process.env.UV_OFFLINE; else process.env.UV_OFFLINE = before;
    fs.rmSync(cfg,{force:true});
    await runtime.updateSettings(settings); // revocation does not uninstall an active environment
  }
}
