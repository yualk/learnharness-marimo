/**
 * Permanent auto-height parent-<iframe> Chromium property suite.
 * Verifies zero resize oscillation (idle & post-collapse), zero drag jitter,
 * zero horizontal tab shift, zero axis/tick SVG collisions, >=3:1 dark slider
 * contrast, zero Code Lab horizontal scroll at 840 px, and immediate mount shimmer.
 *
 * Run: pnpm run verify:iframe
 */
import * as fs from "node:fs";
import * as http from "node:http";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { buildSync } from "esbuild";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { MarimoRuntime } from "../src/marimo-server.ts";
import { Store } from "../src/store.ts";

const REPO = resolve(fileURLToPath(new URL("../", import.meta.url)));

function findChrome() {
  const candidates = [
    process.env.LH_CHROME,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe") : null,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error("Chrome/Chromium not found; set LH_CHROME.");
  return found;
}

function findVenv() {
  const candidates = [
    process.env.LH_TEST_VENV,
    join(REPO, ".venv"),
    process.env.APPDATA ? join(process.env.APPDATA, "LearnHarness", "data", "plugins", "marimo-visualizer", "data", ".venv") : "",
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error("Marimo Python venv not found; set LH_TEST_VENV.");
  return found;
}

const NOTEBOOKS = {
  spokes: String.raw`
n = 192
y, x = np.mgrid[:n, :n]
r = np.hypot(x - 66, y - 77)
angle = np.arctan2(y - 77, x - 66)
card = np.full((n, n), 0.085)
card[r < 56] = 0.91
star = (r < 52) & (r > 6)
card[star] = np.where(np.cos(24 * angle[star]) >= 0, 0.96, 0.045)
freq = np.fft.fftfreq(n) * n
radius = np.hypot(freq[:, None], freq[None, :])
spectrum = np.fft.fft2(card)
power = abs(spectrum) ** 2
energy = np.cumsum(np.bincount(np.ceil(radius).astype(int).ravel(), weights=power.ravel())) / power.sum() * 100
def rgb(gray):
    return np.repeat(np.rint(255 * np.clip(gray, 0, 1)).astype(np.uint8)[:, :, None], 3, axis=2)
def lowpass(c):
    return np.clip(np.fft.ifft2(spectrum * (radius <= c)).real, 0, 1)
cutoff = lh_formula(r"\hat I_{out}=\hat I\;\mathbf{1}_{r\leq\tangle{c}}", c=(44, 2, 96, 1, "gold"))
wipe = lh_compare(rgb(card), rgb(lowpass(44)), before_label="Test card", after_label="44 cycles", value=41)
lh_pane(mo.vstack([lh_title("Which detail disappears first?"), cutoff, wipe], gap=0.4), "left", width="min(44vw, 31rem)")
# %%
p = lh_palette()
c = int(cutoff.values["c"])
rec = lowpass(c)
wipe.set_after(rgb(rec), label=f"{c} cycles")
psnr = -10 * np.log10(max(1e-9, float(np.mean((card - rec) ** 2))))
curve = go.Figure(go.Scatter(x=np.arange(97), y=energy[:97], mode="lines", line=dict(color=p["teal"], width=2.5)))
curve.add_vline(x=c, line_color=p["gold"], line_dash="dot")
curve.add_scatter(x=[c], y=[energy[c]], mode="markers", marker=dict(color=p["gold"], size=11))
curve.update_xaxes(title="Radial cutoff · cycles per image", range=[0, 98])
curve.update_yaxes(title="Energy retained (%)", range=[0, 103])
curve.update_layout(title="Cumulative spectral energy · including DC", showlegend=False, margin=dict(l=50, t=42, b=45, r=12))
cue = "The outer spokes merge too; raise the cutoff until their tips split." if c < 19 else ("The center loses its spokes first: the same 24 cycles fit into a shorter circumference." if c < 65 else "Check the hard edges for ripples: the circular mask still discards high diagonal frequencies.")
lh_pane(mo.vstack([lh_plotly(curve, height=360), lh_metrics(("PSNR", f"{psnr:.1f}", "dB"), ("Energy", f"{energy[c]:.1f}", "%"), ("Cutoff", f"{c}", "cycles", "low-pass radius")), mo.md(cue)], gap=0.55), "right")
`,
  magnus: String.raw`
lh_title("How does circulation bend flow around a cylinder?")
eq = lh_formula(r"\psi(r,\theta) = \tangle{U}\left(r - \frac{1}{r}\right)\sin\theta + \frac{\tangle{G}}{2\pi}\ln r", U=(1.0, 0.5, 2.0, 0.1, "blue"), G=(4.0, -8.0, 8.0, 0.5, "pink"))
eq
# %%
p = lh_palette()
U, G = eq.values["U"], eq.values["G"]
gx = np.linspace(-3, 3, 50)
X, Y = np.meshgrid(gx, gx)
R = np.hypot(X, Y)
psi = np.where(R >= 1, U * (R - 1 / np.maximum(R, 0.2)) * (Y / np.maximum(R, 0.2)) + (G / (2 * np.pi)) * np.log(np.maximum(R, 0.2)), np.nan)
f2d = go.Figure(go.Contour(x=gx, y=gx, z=psi, showscale=False))
f2d.update_layout(title="2D Streamlines").update_xaxes(title="x / R", range=[-3, 3], constrain="domain").update_yaxes(title="y / R", range=[-3, 3], scaleanchor="x", scaleratio=1, constrain="domain")
f3d = go.Figure(go.Surface(x=gx, y=gx, z=np.nan_to_num(psi, nan=0.0), showscale=False))
f3d.update_layout(title="3D Stream Surface", showlegend=False)
theta = np.linspace(-180, 180, 180)
cp = 1 - (2 * np.sin(np.radians(theta)) + G / (2 * np.pi * U)) ** 2
fcp = go.Figure(go.Scatter(x=theta, y=cp, mode="lines", **lh_line("With Γ", color="pink")))
fcp.update_layout(title="Surface Pressure Coefficient Cp(θ)", margin=dict(t=65, b=40, l=45, r=15))
fcp.update_xaxes(title="Angle θ on cylinder", range=[-180, 180], tickvals=[-180, -90, 0, 90, 180], ticktext=["-180°<br>front", "-90°<br>bottom", "0°<br>rear", "90°<br>top", "180°<br>front"])
fcp.update_yaxes(title="Cp(θ)", range=[-16, 2])
mo.hstack([lh_lenses({"2D Stream": lh_plotly(f2d, height=360), "3D Surface": lh_plotly(f3d, height=360)}), lh_plotly(fcp, height=360)], widths="equal", wrap=True)
`,
  spline: String.raw`
w = ScatterWidget(data=[{"x": 120, "y": 140, "color": "#1f77b4"}, {"x": 220, "y": 210, "color": "#ff7f0e"}], n_classes=2, brushsize=18, width=320, height=260)
lh_pane(mo.vstack([lh_title("How does brush size affect drawn knots?"), w]), "left", width="340px")
# %%
xy = lh_scatter_xy(w)
fig = go.Figure(go.Scatter(x=xy[:, 0] if len(xy) else [0], y=xy[:, 1] if len(xy) else [0], mode="markers"))
fig.update_layout(title="Drawn points").update_xaxes(range=[0, 320]).update_yaxes(range=[0, 260])
lh_pane(lh_plotly(fig, height=320), "right")
`,
  codelab: String.raw`
lh_title("Implement a smooth sigmoid response")
lab = lh_code_lab(starter="import math\n\ndef sigmoid(x):\n    # Return 1 / (1 + exp(-x))\n    return 1.0 / (1.0 + math.exp(-x))", language="python", label="Implement sigmoid(x)", submit_label="Run & Check")
lab
# %%
res = lab.check_python("sigmoid", [("origin", (0.0,), 0.5, "At 0, denominator is 2."), ("positive", (2.0,), 0.880797, "Check sign in exponent.")], tol=1e-4)
res.panel
# %%
xs = np.linspace(-6, 6, 120)
ys = [res.fn(float(v)) for v in xs] if res.fn else [0.0] * len(xs)
fig = go.Figure(go.Scatter(x=xs, y=ys, mode="lines", **lh_line("Your function")))
fig.update_layout(title="Sigmoid curve").update_xaxes(range=[-6, 6]).update_yaxes(range=[-0.1, 1.1])
lh_plotly(fig, height=320)
`,
};

function relLum(r, g, b) {
  const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const l1 = relLum(...a), l2 = relLum(...b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function parseRgb(str) {
  const m = String(str || "").match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const s = String(str || "").match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (s) return [Number(s[1]) * 255, Number(s[2]) * 255, Number(s[3]) * 255];
  return null;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener("message", ev => {
      const m = JSON.parse(String(ev.data));
      if (m.method) this.onEvent?.(m.method, m.params);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(JSON.stringify(m.error)));
        else p.resolve(m.result);
      }
    });
  }
  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res(), { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr, contextId) {
    const params = { expression: expr, returnByValue: true, awaitPromise: true };
    if (contextId !== undefined) params.contextId = contextId;
    const r = await this.send("Runtime.evaluate", params);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  close() { this.ws.close(); }
}

export async function withIframe(notebooks, run) {
const chromePath = findChrome();
const venvPath = findVenv();
const dir = fs.mkdtempSync(join(tmpdir(), "lh-iframe-props-"));
fs.mkdirSync(join(dir, "notebooks"), { recursive: true });
fs.symlinkSync(venvPath, join(dir, ".venv"), process.platform === "win32" ? "junction" : "dir");

const store = new Store(dir);
const lease = store.acquireActivationLease();
const settings = { ...DEFAULT_SETTINGS, trustLocalPython: true };
const runtime = new MarimoRuntime(dir, undefined, settings, {}, lease);

let hostServer;
let chrome;
let cdp;

try {
  const st = await runtime.ensureStarted(settings);
  const slugs = {};
  let spokesRec;
  for (const [name, raw] of Object.entries(notebooks)) {
    const { code } = await runtime.normalizeCode(raw);
    const val = await runtime.validateCode(code);
    if (!val.ok) throw new Error(`Notebook ${name} failed validation: ${val.error}`);
    const rec = store.createVisualizer({ title: name, summary: "Invariant suite", sessionId: "prop", packages: [], code });
    slugs[name] = rec.routeSlug;
    if (name === "spokes") spokesRec = rec;
  }

  let navId = 0;
  let currentNbUrl = "";
  let currentTheme = "dark";
  const hostHtml = () => `<!doctype html><html class="${currentTheme}"><head><meta charset="utf-8">
    <style>body{margin:0;background:${currentTheme === "dark" ? "#141414" : "#fcfcfa"};padding:16px;box-sizing:border-box}</style>
    </head><body>
    <div id="stage" style="width:100%;height:420px;box-sizing:border-box">
      <iframe id="f" src="${currentNbUrl}" style="width:100%;height:100%;border:0;display:block"></iframe>
    </div>
    <script>
      window.__navId = ${navId};
      window.__resizes = [];
      window.__settled = false;
      window.__painted = false;
      const stage = document.getElementById('stage');
      const f = document.getElementById('f');
      let expanded = false, savedInline = 420;
      window.addEventListener('message', e => {
        if (e.source !== f.contentWindow) return;
        const d = e.data;
        if (!d) return;
        if (d.type === 'lh-marimo-painted') window.__painted = true;
        if (d.type === 'lh-marimo-settled') window.__settled = true;
        if (d.type === 'lh-marimo-resize') {
          window.__resizes.push({ t: Math.round(performance.now()), h: d.height, expanded });
          if (!expanded) {
            savedInline = Math.max(240, Math.min(2200, Math.round(d.height)));
            stage.style.height = savedInline + 'px';
          }
        }
      });
      window.__setExpanded = next => {
        expanded = next;
        if (expanded) {
          stage.style.position = 'fixed'; stage.style.inset = '40px 20px 20px';
          stage.style.width = 'auto'; stage.style.height = 'auto';
        } else {
          stage.style.position = ''; stage.style.inset = '';
          stage.style.width = '100%'; stage.style.height = savedInline + 'px';
        }
        const avail = Math.round(stage.getBoundingClientRect().height);
        f.contentWindow.postMessage({ type: 'lh-marimo-layout', expanded, availableHeight: avail }, '*');
      };
    </script></body></html>`;

  const shimmerHtml = `<!doctype html><html class="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css">
    <style>:root{--card:#141414;--card-foreground:#e8eaed;--foreground:#e8eaed;--muted:#222428;--muted-foreground:#9ca3af;--border:#2c2f36;}</style>
    </head><body><div id="mount"></div><script type="module">
    import { activate } from "/main.js";
    const renderers = new Map();
    const rec = ${JSON.stringify(spokesRec)};
    const state = { settings: ${JSON.stringify(settings)}, runtime: ${JSON.stringify(st)}, visualizers: [rec] };
    activate({
      signal: new AbortController().signal,
      registerToolRenderer(r) { renderers.set(r.toolName, r); },
      registerSettings() {}, onNotification() { return () => {}; }, onResync() { return () => {}; },
      call(op) { return op === "get-state" ? Promise.resolve(state) : Promise.resolve(state.runtime); },
      ui: { highlightCode: () => Promise.resolve({ status: "plain", reason: "unavailable" }) },
      app: { openSettings() {} },
    });
    const host = document.getElementById("mount");
    renderers.get("marimo_visualize").mount(host, {
      toolName: "marimo_visualize", toolCallId: "shimmer", state: "output-available",
      input: { title: rec.title },
      result: { content: [], details: { visualizerId: rec.id, revision: rec.revision, title: rec.title, summary: rec.summary, routeSlug: rec.routeSlug, file: rec.file, packages: [], sessionId: rec.sessionId, validationMs: 0, warnings: [] } },
      signal: new AbortController().signal,
    });
    // Measure the actual shell after its message handler, including the resize footer.
    window.__cold = {};
    window.addEventListener("message", event => {
      const frame = host.querySelector("iframe");
      if (!frame || frame.contentWindow !== event.source || event.origin !== new URL(frame.src).origin) return;
      const shell = frame.closest(".lh-marimo-frame");
      const type = event.data?.type;
      requestAnimationFrame(() => {
        if (type === "lh-marimo-ready") window.__cold.reserved = shell.offsetHeight;
        if (type === "lh-marimo-painted" && frame.classList.contains("lh-marimo-loaded") && !frame.inert) {
          window.__cold.measured = event.data.height;
          window.__cold.reveal = shell.offsetHeight;
        }
        if (type === "lh-marimo-settled") window.__cold.settle = shell.offsetHeight;
      });
    });
    window.__hasShimmer = () => {
      const el = document.querySelector(".lh-marimo-status .lh-marimo-shimmer");
      return Boolean(el && !el.hidden);
    };
    </script></body></html>`;

  // Use the current shell even when dist has not been built or is stale.
  const main = spokesRec && buildSync({ entryPoints: [join(REPO, "src/main.ts")], bundle: true, format: "esm", write: false }).outputFiles[0].contents;
  hostServer = http.createServer((req, res) => {
    if (req.url === "/main.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(main); return; }
    if (req.url === "/styles.css") { res.writeHead(200, { "content-type": "text/css" }); res.end(fs.readFileSync(join(REPO, "src/styles.css"))); return; }
    if (req.url === "/shimmer") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(shimmerHtml); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(hostHtml());
  });
  await new Promise(r => hostServer.listen(0, "127.0.0.1", r));
  const hostPort = hostServer.address().port;

  const profile = join(dir, "chrome");
  chrome = spawn(chromePath, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--enable-unsafe-swiftshader",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
    "--disable-features=CalculateNativeWinOcclusion", "about:blank",
  ], { windowsHide: true, stdio: "ignore" });

  let wsUrl = "";
  for (let i = 0; i < 80; i++) {
    const f = join(profile, "DevToolsActivePort");
    if (fs.existsSync(f)) {
      const p = fs.readFileSync(f, "utf8").split(/\r?\n/)[0];
      try {
        const list = await (await fetch(`http://127.0.0.1:${p}/json/list`)).json();
        const tab = list.find(x => x.type === "page" && x.webSocketDebuggerUrl);
        if (tab) { wsUrl = tab.webSocketDebuggerUrl; break; }
      } catch {}
    }
    await delay(100);
  }
  if (!wsUrl) throw new Error("Chrome CDP did not start");

  cdp = new CDP(wsUrl);
  const contexts = new Map();
  cdp.onEvent = (method, params) => {
    if (method === "Runtime.executionContextsCleared") contexts.clear();
    if (method === "Runtime.executionContextDestroyed") contexts.delete(params.executionContextId);
    if (method === "Runtime.executionContextCreated") {
      const { id, auxData } = params.context;
      if (auxData?.isDefault) contexts.set(id, auxData.frameId);
    }
  };
  await cdp.open();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  async function childContext(main) {
    const tree = await cdp.send("Page.getFrameTree");
    const child = tree.frameTree.childFrames?.[0]?.frame;
    if (!child) throw new Error("Child iframe not found");
    if (main) {
      for (const [id, frame] of contexts) if (frame === child.id) return id;
      throw new Error(`No default execution context for child ${child.id}`);
    }
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: child.id, worldName: "lh-probe" });
    return executionContextId;
  }

  async function openInIframe(name, width, theme, { main = false, reduce = false } = {}) {
    navId++;
    currentTheme = theme;
    currentNbUrl = `${st.baseUrl}/nb/${slugs[name]}/?embed=true&show-chrome=false&inline=1&theme=${theme}`;
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 920, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setEmulatedMedia", { features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" },
    ] });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${hostPort}/?nav=${navId}` });
    for (let i = 0; i < 120; i++) {
      try {
        if (await cdp.eval(`window.__navId === ${navId} && window.__settled === true`)) {
          await delay(500);
          return await childContext(main);
        }
      } catch (error) {
        if (!/Cannot find context|Execution context was destroyed/.test(error.message)) throw error;
      }
      await delay(150);
    }
    const state = await cdp.eval(`({nav:window.__navId, painted:window.__painted, settled:window.__settled,
      resizes:window.__resizes?.slice(-3), ready:document.readyState})`);
    throw new Error(`${name}@${width}/${theme} nav ${navId} did not settle: ${JSON.stringify(state)}`);
  }

  await run(cdp, openInIframe, hostPort);
} finally {
  cdp?.close();
  chrome?.kill();
  hostServer?.close();
  await runtime.dispose();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
}

export const probe = `
  const visible = el => {
    if (!el?.isConnected || !el.checkVisibility({opacityProperty:true, visibilityProperty:true})) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const deep = (selector, root = document) => {
    const found = [...root.querySelectorAll(selector)];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) found.push(...deep(selector, el.shadowRoot));
    return found;
  };
  const waitFor = async (read, timeout = 4000) => {
    const end = performance.now() + timeout;
    do {
      const result = read();
      if (result) return result;
      await new Promise(requestAnimationFrame);
    } while (performance.now() < end);
    return null;
  };
`;

export async function press(cdp, ctx, expression) {
  const [origin, point] = await Promise.all([
    cdp.eval(`(() => { const {x,y} = document.getElementById('f').getBoundingClientRect(); return {x,y}; })()`),
    cdp.eval(expression, ctx),
  ]);
  if (!point) return null;
  const x = origin.x + point.x, y = origin.y + point.y;
  const mouse = (type, dx, buttons) => cdp.send("Input.dispatchMouseEvent", {
    type, x: x + dx, y, buttons, button: type === "mouseMoved" && !buttons ? "none" : "left",
    clickCount: type === "mouseMoved" ? 0 : 1,
  });
  await mouse("mouseMoved", 0, 0);
  await mouse("mousePressed", 0, 1);
  return { move: dx => mouse("mouseMoved", dx, 1), release: dx => mouse("mouseReleased", dx, 0) };
}

const center = `(() => {
  const el = window.__param();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {x:r.left+r.width/2, y:r.top+r.height/2};
})()`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await withIframe(NOTEBOOKS, async (cdp, openInIframe, hostPort) => {
  const violations = [];
  const report = [];

  function record(label, checks) {
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    for (const f of failed) violations.push(`${label}: ${f}`);
    report.push({ label, ok: failed.length === 0, checks });
  }

  // 0. Shimmer check (zero blank dark mount flash)
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${hostPort}/shimmer` });
  let hasShimmer = false;
  for (let i = 0; i < 40; i++) {
    hasShimmer = await cdp.eval(`typeof window.__hasShimmer === 'function' && window.__hasShimmer()`);
    if (hasShimmer) break;
    await delay(50);
  }
  record("shimmer@1024/dark", { shimmerPresent: hasShimmer });
  const cold = await cdp.eval(`(async () => {
    ${probe}
    await waitFor(() => window.__cold?.settle, 15000);
    return window.__cold;
  })()`);
  const deltaPx = Math.abs(cold.reveal - cold.settle);
  record("shell cold reveal@1024/dark", {
    initialReservation: cold.reserved === 540,
    paintedHeight: cold.measured > 0 && cold.reveal !== cold.reserved,
    stableReveal: deltaPx <= 4,
  });
  report.at(-1).heights = { ...cold, deltaPx };

  // 1. Spokes: auto-height iframe idle stability + Expand/Collapse + Drag jitter
  for (const [width, theme] of [[740, "dark"], [840, "dark"], [1024, "dark"], [1440, "dark"], [840, "light"]]) {
    const ctx = await openInIframe("spokes", width, theme);
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(3000);
    const idleResizes = await cdp.eval(`window.__resizes.length`);

    // Expand -> Collapse oscillation check
    await cdp.eval(`window.__setExpanded(true)`);
    await delay(900);
    await cdp.eval(`window.__setExpanded(false)`);
    await delay(1000);
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const postCollapseResizes = await cdp.eval(`window.__resizes.length`);

    const ready = await cdp.eval(`(async () => {
      ${probe}
      await document.fonts.ready;
      window.__param = () => deep('.katex-html [data-tangle-param="c"]').find(visible);
      const pane = () => document.querySelector('[data-lh-pane="right"]');
      const elements = () => [pane()?.querySelector('marimo-plotly'), pane()?.querySelector('dl')];
      let previous;
      const stable = await waitFor(() => {
        const nodes = [window.__param(), ...elements()];
        const rects = nodes.every(visible) && JSON.stringify(nodes.map(n => n.getBoundingClientRect()));
        const match = rects && previous === rects;
        previous = rects;
        return match;
      });
      if (!stable) {
        const w0 = deep('marimo-anywidget')[0];
        const chain = [];
        for (let n = w0; n; n = n.parentElement || n.getRootNode?.()?.host) {
          const cs = getComputedStyle(n);
          const r = n.getBoundingClientRect();
          chain.push(n.tagName + '.' + String(n.className || '').slice(0, 30) + '[d=' + cs.display + ',o=' + cs.opacity + ',v=' + cs.visibility + ',w=' + Math.round(r.width) + ',h=' + Math.round(r.height) + ']');
        }
        return { paramFound: !!window.__param(), stable: false, diag: { chain, appH: document.getElementById('App')?.getBoundingClientRect().height } };
      }
      const samples = [];
      const tick = () => {
        const [plot, dl] = elements();
        samples.push(visible(plot) && visible(dl) ?
          [plot.getBoundingClientRect().height, dl.getBoundingClientRect().top] : null);
        window.__frame = requestAnimationFrame(tick);
      };
      tick();
      window.__finish = () => { cancelAnimationFrame(window.__frame); return samples; };
      window.__cue = (value, text) => waitFor(() =>
        Number(window.__param()?.textContent) === value && pane()?.textContent.includes(text));
      return {paramFound:true, stable:true};
    })()`, ctx);
    const drag = ready.stable && await press(cdp, ctx, center);
    let paramChanged = false, cuesSeen = 0;
    if (drag) {
      for (const [dx, value, cue] of [[-96, 12, "outer spokes"], [0, 44, "center loses"], [96, 76, "hard edges"], [0, 44, "center loses"]]) {
        await drag.move(dx);
        if (await cdp.eval(`window.__cue(${value}, "${cue}")`, ctx)) cuesSeen++;
        if (dx && await cdp.eval(`Number(window.__param()?.textContent) === ${value}`, ctx)) paramChanged = true;
      }
      await drag.release(0);
      await delay(450);
    }
    const samples = ready.stable ? await cdp.eval(`window.__finish()`, ctx) : [];
    const constant = i => samples.length > 1 && samples.every(s => s && s[i] === samples[0][i]);
    if (!ready.stable) console.error(`spokes@${width}/${theme} diag:`, JSON.stringify(ready.diag));
    record(`spokes@${width}/${theme}`, {
      idleResizesZero: idleResizes === 0,
      postCollapseResizesZero: postCollapseResizes === 0,
      paramFound: ready.paramFound && (!ready.stable || !!drag),
      stableRects: ready.stable,
      paramChanged,
      dragCuesChanged: cuesSeen === 4,
      dragPlotJitterZero: constant(0),
      dragReadoutJitterZero: constant(1),
    });
  }

  // 2. Magnus: horizontal tab shift + multiline <br> x-tick/axis-title collision + idle stability
  for (const [width, theme] of [[360, "dark"], [840, "dark"], [1024, "dark"], [1440, "dark"], [1024, "light"]]) {
    const ctx = await openInIframe("magnus", width, theme);
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const idleResizes = await cdp.eval(`window.__resizes.length`);

    const axisGap = await cdp.eval(`(() => {
      let minGap = null;
      for (const p of document.querySelectorAll('marimo-plotly')) {
        const sr = p.shadowRoot;
        const xt = sr?.querySelector('.g-xtitle text, .xtitle')?.getBoundingClientRect();
        const ticks = [...(sr?.querySelectorAll('.xtick text') ?? [])].map(t => t.getBoundingClientRect()).filter(r => r.height > 0);
        if (xt && xt.height > 0 && ticks.length) {
          const gap = xt.top - Math.max(...ticks.map(r => r.bottom));
          if (minGap === null || gap < minGap) minGap = gap;
        }
      }
      return minGap;
    })()`, ctx);

    const tabChecks = {};
    if (width >= 840) {
      const tabProbe = `${probe}
        const tabs = () => document.querySelector('marimo-tabs')?.shadowRoot?.querySelectorAll('[role="tab"]');
        const active = t => visible(t) && t.matches('[aria-selected="true"],[data-state="active"]');`;
      // Radix switches on mouse down, not a synthetic click.
      const click = await press(cdp, ctx, `(() => {
        ${tabProbe}
        const initial = tabs();
        if (!active(initial?.[0]) || !visible(initial[1]) || active(initial[1])) return null;
        window.__tabLeft = initial[0].getBoundingClientRect().left;
        const r = initial[1].getBoundingClientRect();
        return {x:r.left+r.width/2, y:r.top+r.height/2};
      })()`);
      if (click) await click.release(0);
      const shift = click && await cdp.eval(`(async () => {
        ${tabProbe}
        if (!await waitFor(() => active(tabs()?.[1]))) return null;
        await new Promise(resolve => setTimeout(resolve, 500));
        const current = tabs();
        if (!active(current?.[1]) || !visible(current[0])) return null;
        return Math.abs(current[0].getBoundingClientRect().left - window.__tabLeft);
      })()`, ctx);
      tabChecks.tabActivated = Number.isFinite(shift);
      tabChecks.tabHorizontalShiftZero = tabChecks.tabActivated && shift <= 1;
    }

    // 16ms rAF inner plot-area vertical stability check while dragging formula parameter G
    const dragChecks = {};
    if (width === 1024 && theme === "dark") {
      const found = await cdp.eval(`(async () => {
        ${probe}
        window.__param = () => deep('.katex-html [data-tangle-param="G"]').find(visible);
        return !!await waitFor(window.__param);
      })()`, ctx);
      const drag = found && await press(cdp, ctx, center);
      dragChecks.paramFound = !!drag;
      dragChecks.innerPlotDragBounceZero = false;
      if (drag) {
        await cdp.eval(`(() => {
          window.__innerH = []; window.__innerBot = []; window.__missing = 0; window.__rec = true;
          const tick = () => {
            const p = [...document.querySelectorAll('marimo-plotly')].at(-1);
            const bg = p?.shadowRoot?.querySelector('.nsewdrag')?.getBoundingClientRect();
            if (bg && bg.height > 0 && bg.width > 0) { window.__innerH.push(bg.height); window.__innerBot.push(bg.bottom); }
            else window.__missing++;
            if (window.__rec) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })()`, ctx);
        for (const dx of [-60, 40, 120, -40, 0]) {
          await drag.move(dx);
          await delay(140);
          if (dx === -60) dragChecks.paramChanged = await cdp.eval(`!!window.__param() && Number(window.__param().textContent) !== 4`, ctx);
        }
        await drag.release(0);
        await delay(300);
        dragChecks.innerPlotDragBounceZero = await cdp.eval(`(() => {
          window.__rec = false;
          const stable = a => a.length > 1 && Math.max(...a) - Math.min(...a) <= 0.5;
          return window.__missing === 0 && stable(window.__innerH) && stable(window.__innerBot);
        })()`, ctx);
      }
    }
    record(`magnus@${width}/${theme}`, {
      idleResizesZero: idleResizes === 0,
      axisOverlapClear: Number.isFinite(axisGap) && axisGap >= 2,
      ...tabChecks,
      ...dragChecks,
    });
  }

  // 3. Spline/ScatterWidget: dark & light slider contrast >= 3.0:1 + idle stability
  for (const theme of ["dark", "light"]) {
    const ctx = await openInIframe("spline", 840, theme);
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const idleResizes = await cdp.eval(`window.__resizes.length`);
    const sliderInfo = await cdp.eval(`(async () => {
      ${probe}
      let previous;
      return await waitFor(() => {
        const bg = getComputedStyle(document.body).backgroundColor;
        const colors = deep('input[type="range"]').filter(visible).map(el => ({ bg, track:getComputedStyle(el).backgroundColor }));
        const key = JSON.stringify(colors);
        const stable = colors.length && key === previous;
        previous = key;
        return stable && colors;
      }) ?? [];
    })()`, ctx);
    const sliderFound = sliderInfo.length > 0;
    record(`spline@840/${theme}`, {
      idleResizesZero: idleResizes === 0,
      sliderFound,
      sliderContrastAtLeast3: sliderFound && sliderInfo.every(({bg, track}) => {
        const a = parseRgb(bg), b = parseRgb(track);
        return a && b && contrast(a, b) >= 3;
      }),
    });
  }

  // 4. Code Lab: zero horizontal scroll at 840 px + idle stability
  {
    const ctx = await openInIframe("codelab", 840, "dark");
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const idleResizes = await cdp.eval(`window.__resizes.length`);
    const overflow = await cdp.eval(`(() => {
      ${probe}
      const diffs = deep('.cm-scroller').map(el => el.scrollWidth - el.clientWidth);
      return { count: diffs.length, maxOverflow: diffs.length ? Math.max(...diffs) : 999 };
    })()`, ctx);
    record("codelab@840/dark", {
      idleResizesZero: idleResizes === 0,
      editorFound: overflow.count > 0,
      zeroHorizontalScroll: overflow.maxOverflow <= 2,
    });
  }

  console.log(JSON.stringify({ totalChecks: report.length, violations, report }, null, 2));
  if (violations.length) process.exitCode = 1;
});
