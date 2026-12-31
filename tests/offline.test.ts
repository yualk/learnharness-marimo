import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { OFFLINE_ASSETS_PY, OFFLINE_PY } from "../src/py-runtime.ts";

function probe(code: string) {
  const python = process.env.LH_CHART_PYTHON || (process.platform === "win32" ? "python" : "python3");
  const result = spawnSync(python, ["-I", "-S", "-"], {
    input: OFFLINE_PY + code, encoding: "utf8", windowsHide: true, timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test("offline MathJax uses the default or versioned public mount and the late-load filename", () => {
  probe(OFFLINE_ASSETS_PY + String.raw`
script = b'load("https://cdn.jsdelivr.net/npm/mathjax-full@3.2.2/es5/tex-mml-svg.min.js")'
assert localize_assets(script) == b'load("/lh-assets/math/mathjax/tex-mml-svg.js")'
assert localize_assets(script, math_root='/lh-assets/math-v42') == b'load("/lh-assets/math-v42/mathjax/tex-mml-svg.js")'
`);
});

const math = new URL("../dist/math/", import.meta.url);
test("built math assets support SVG, lazy TeX extensions and WOFF2 only", {
  skip: !existsSync(new URL("../dist/", import.meta.url)) && "Run pnpm run build to check distribution assets",
}, async () => {
  const read = (file: string) => readFileSync(new URL(file, math), "utf8");
  assert.ok(read("katex/LICENSE").trim());
  assert.ok(read("mathjax/LICENSE").trim());
  const svg = read("mathjax/tex-mml-svg.js");
  // Recover absolute SVG commands and compare every endpoint and control point.
  const original = readFileSync(new URL("../node_modules/mathjax/es5/tex-mml-svg.js", import.meta.url), "utf8");
  const paths = /"(-?\d+[ -]-?\d+[qtlhvQTLHVZM][- 0-9qtlhvQTLHVZM]*)"/g;
  const expected = Array.from(original.matchAll(paths), match => match[1]);
  assert.ok(expected.length > 0);
  let index = 0;
  for (const [, data] of svg.matchAll(paths)) {
    let x = 0, y = 0, absolute = "";
    for (const [segment] of ("M" + data).matchAll(/[A-Za-z][^A-Za-z]*/g)) {
      const op = segment.charAt(0);
      const command = op.toUpperCase();
      const values = (segment.match(/-?\d+/g) ?? []).map((value, i) =>
        Number(value) + (op === command ? 0 : op === "v" || i % 2 ? y : x));
      if (command === "H") x = values[0]!;
      else if (command === "V") y = values[0]!;
      else if (command !== "Z") {
        x = values.at(-2)!;
        y = values.at(-1)!;
      }
      absolute += command + values.join(" ");
    }
    assert.equal(absolute, "M" + expected[index++]);
  }
  assert.equal(index, expected.length);

  const jax = new URL("mathjax/", math);
  assert.deepEqual(readdirSync(jax).sort(), ["LICENSE", "input", "tex-mml-svg.js"]);
  assert.deepEqual(readdirSync(new URL("input/", jax)), ["tex"]);
  const extensions = readdirSync(new URL("input/tex/extensions/", jax));
  assert.ok(extensions.includes("mhchem.js"));
  const preload = svg.match(/\.preLoad\("input\/tex-base",([^)]+)\)/)?.[1];
  assert.ok(preload);
  for (const name of ["ams", "autoload", "configmacros", "newcommand", "noundefined", "require"]) {
    assert.ok(preload.includes(`"[tex]/${name}"`));
    assert.ok(!extensions.includes(`${name}.js`));
  }

  const fonts = readdirSync(new URL("katex/fonts/", math));
  assert.equal(fonts.length, 20);
  assert.ok(fonts.every(font => font.endsWith(".woff2")));
  const css = read("katex/katex.min.css");
  assert.doesNotMatch(css, /url\([^)]*\.(?:ttf|woff)\b/i);
  for (const font of fonts) assert.ok(css.includes(`url(fonts/${font})`));

  // Exercise the generated ESM boundary; dist is absent before the first build.
  const katex = await import(new URL("katex/katex.mjs", math).href);
  assert.equal(typeof katex.render, "function");
  assert.equal(katex.render, katex.default.render);
  assert.equal(katex.renderToString, katex.default.renderToString);
  assert.match(katex.renderToString(String.raw`\frac{1}{2}`), /class="mfrac"/);

  // Verify lossless dist/math.br unpacks byte-for-byte identically to dist/math/.
  const { cpSync, mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { ensureMathDir } = await import("../src/marimo-server.ts");
  const distDir = fileURLToPath(new URL("../dist/", import.meta.url));
  const simCode = mkdtempSync(join(tmpdir(), "lh-math-code-"));
  const simData = mkdtempSync(join(tmpdir(), "lh-math-data-"));
  try {
    cpSync(join(distDir, "math.br"), join(simCode, "math.br"));
    cpSync(join(distDir, "math", "katex", "fonts"), join(simCode, "math", "katex", "fonts"), { recursive: true });
    const unpacked = ensureMathDir(simCode, simData);
    assert.ok(unpacked.startsWith(simData));
    for (const rel of ["katex/katex.mjs", "katex/katex.min.css", "mathjax/tex-mml-svg.js", "mathjax/input/tex/extensions/mhchem.js"]) {
      assert.deepEqual(readFileSync(join(unpacked, ...rel.split("/"))), readFileSync(join(distDir, "math", ...rel.split("/"))));
    }
    assert.equal(readdirSync(join(unpacked, "katex", "fonts")).length, 20);
  } finally {
    rmSync(simCode, { recursive: true, force: true });
    rmSync(simData, { recursive: true, force: true });
  }
});

test("offline policy rejects DNS, TCP, datagrams and HTTP before dispatch", () => {
  probe(String.raw`
import socket, sys, urllib.request

def blocked(fn, *args):
    try:
        fn(*args)
    except PermissionError as exc:
        assert 'Offline visualizer' in str(exc), exc
    else:
        raise AssertionError(fn)

# Fail closed even if the policy regresses. Only numeric loopback addresses
# reach real socket methods; external destinations use synthetic events.
def stop(event, args):
    if event in {'socket.getaddrinfo', 'socket.gethostbyname', 'socket.gethostbyaddr',
                 'socket.connect', 'socket.sendto', 'socket.sendmsg', 'urllib.Request'}:
        raise AssertionError('escaped: ' + event)
sys.addaudithook(stop)
for event in ('socket.connect', 'socket.sendto', 'socket.sendmsg'):
    blocked(sys.audit, event, None, ('192.0.2.1', 80))
blocked(socket.getaddrinfo, 'localhost', 80)
blocked(socket.gethostbyname, 'localhost')
blocked(socket.gethostbyname_ex, 'localhost')
blocked(socket.gethostbyaddr, '127.0.0.1')
blocked(socket.getnameinfo, ('127.0.0.1', 80), 0)
blocked(urllib.request.urlopen, 'https://updates.invalid/version')
address = ('127.0.0.1', 9)
with socket.socket() as tcp, socket.socket(type=socket.SOCK_DGRAM) as udp:
    blocked(tcp.connect, address)
    blocked(tcp.connect_ex, address)
    blocked(tcp.bind, ('0.0.0.0', 0))
    blocked(udp.connect, address)
    blocked(udp.sendto, b'probe', address)
    if hasattr(udp, 'sendmsg'):
        blocked(udp.sendmsg, [b'probe'], [], 0, address)
`);
});

test("asyncio can start a loopback server and use its wakeup pair but cannot open a client", () => {
  probe(String.raw`
import asyncio, socket
async def main():
    async with await asyncio.start_server(lambda r, w: w.close(), '127.0.0.1', 0) as server:
        address = server.sockets[0].getsockname()
        assert server.is_serving()
        try:
            await asyncio.open_connection(*address)
        except PermissionError as exc:
            assert 'Offline visualizer' in str(exc)
        else:
            raise AssertionError('unexpected client connection')
        a, b = socket.socketpair()
        with a, b:
            a.sendall(b'x')
            assert b.recv(1) == b'x'
        assert await asyncio.to_thread(lambda: 42) == 42
asyncio.run(main())
`);
});

test("validator launch permission is thread-local, temporary and does not allow networking", () => {
  probe(String.raw`
import os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
command = [sys.executable, '-I', '-S', '-c', 'print(42)']
def denied(fn, *args):
    try:
        fn(*args)
    except PermissionError as exc:
        assert 'Offline visualizer' in str(exc)
    else:
        raise AssertionError(fn)
for event in ('os.exec', 'os.spawn', 'os.posix_spawn', 'os.fork', 'os.forkpty',
              'os.startfile', '_winapi.CreateProcess', '_posixsubprocess.fork_exec'):
    denied(sys.audit, event)
denied(os.system, 'echo unexpected')
with ThreadPoolExecutor(1) as pool:
    with _offline_allow_process():
        pool.submit(denied, subprocess.run, command).result()
        denied(sys.audit, 'socket.connect', None, ('127.0.0.1', 9))
        assert subprocess.check_output(command).strip() == b'42'
denied(subprocess.run, command)
`);
});

test("runtime pins marimo and wigglystuff and clears broken venv readiness on failed startup", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { MarimoRuntime, PINNED_RUNTIME_PACKAGES } = await import("../src/marimo-server.ts");
  assert.equal(PINNED_RUNTIME_PACKAGES.marimo, "marimo==0.25.2");
  assert.equal(PINNED_RUNTIME_PACKAGES.wigglystuff, "wigglystuff==0.6.3");

  const dir = mkdtempSync(join(tmpdir(), "lh-broken-venv-"));
  try {
    const venvBin = join(dir, ".venv", process.platform === "win32" ? "Scripts" : "bin");
    mkdirSync(venvBin, { recursive: true });
    const fakePython = join(venvBin, process.platform === "win32" ? "python.exe" : "python");
    writeFileSync(fakePython, "not-a-real-python-binary");
    const marker = join(dir, ".venv", ".lh-marimo-0.25.2-v2");
    writeFileSync(marker, "uv");
    const runtime = new MarimoRuntime(dir);
    assert.equal(runtime.status.venvReady, true);
    await assert.rejects(() => runtime.ensureStarted(), /damaged or missing required packages/i);
    assert.equal(runtime.status.venvReady, false);
    assert.equal(existsSync(marker), false);
    await runtime.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("installed wigglystuff matches every offline localization patch with zero warnings", {
  skip: !process.env.LH_CHART_PYTHON && "Set LH_CHART_PYTHON to verify live wigglystuff offline patches",
}, () => {
  const result = spawnSync(process.env.LH_CHART_PYTHON!, ["-I", "-c", "from pathlib import Path\nimport sys\n" + OFFLINE_ASSETS_PY + "\n_localize_widgets('/lh-assets/math')\nassert not _OFFLINE_PATCH_WARNINGS, _OFFLINE_PATCH_WARNINGS\n"], {
    encoding: "utf8", windowsHide: true, timeout: 15000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
