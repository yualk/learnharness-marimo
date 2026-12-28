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
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { MarimoRuntime } from "../src/marimo-server.ts";
import { Store } from "../src/store.ts";

const REPO = resolve(fileURLToPath(new URL("../", import.meta.url)));
const DIST_DIR = join(REPO, "dist");

function findChrome() {
  const candidates = [
    process.env.LH_CHROME,
    "C:/Users/Yusuf/AppData/Local/Google/Chrome/Application/chrome.exe",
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
fcp.update_layout(title="Surface Pressure Coefficient Cp(θ)")
fcp.update_xaxes(title="Angle θ on cylinder", range=[-180, 180], tickvals=[-180, -90, 0, 90, 180], ticktext=["-180°<br>front", "-90°<br>bottom", "0°<br>rear", "90°<br>top", "180°<br>front"])
fcp.update_yaxes(title="Cp(θ)", range=[-16, 2])
mo.hstack([lh_lenses({"2D Stream": lh_plotly(f2d, height=360), "3D Surface": lh_plotly(f3d, height=360)}), lh_plotly(fcp, height=360)], widths="equal", wrap=True)
`,
  spline: String.raw`
lh_title("How does brush size affect drawn knots?")
w = ScatterWidget(data=[{"x": 120, "y": 140, "color": "#1f77b4"}, {"x": 220, "y": 210, "color": "#ff7f0e"}], n_classes=2, brushsize=18, width=320, height=260)
w
# %%
xy = lh_scatter_xy(w)
fig = go.Figure(go.Scatter(x=xy[:, 0] if len(xy) else [0], y=xy[:, 1] if len(xy) else [0], mode="markers"))
fig.update_layout(title="Drawn points").update_xaxes(range=[0, 320]).update_yaxes(range=[0, 260])
lh_plotly(fig, height=320)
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
const violations = [];
const report = [];

try {
  const st = await runtime.ensureStarted(settings);
  const slugs = {};
  let spokesRec;
  for (const [name, raw] of Object.entries(NOTEBOOKS)) {
    const { code } = await runtime.normalizeCode(raw);
    const val = await runtime.validateCode(code);
    if (!val.ok) throw new Error(`Notebook ${name} failed validation: ${val.error}`);
    const rec = store.createVisualizer({ title: name, summary: "Invariant suite", sessionId: "prop", packages: [], code });
    slugs[name] = rec.routeSlug;
    if (name === "spokes") spokesRec = rec;
  }

  let currentNbUrl = "";
  let currentTheme = "dark";
  const hostHtml = () => `<!doctype html><html class="${currentTheme}"><head><meta charset="utf-8">
    <style>body{margin:0;background:${currentTheme === "dark" ? "#141414" : "#fcfcfa"};padding:16px;box-sizing:border-box}</style>
    </head><body>
    <div id="stage" style="width:100%;height:420px;box-sizing:border-box">
      <iframe id="f" src="${currentNbUrl}" style="width:100%;height:100%;border:0;display:block"></iframe>
    </div>
    <script>
      window.__resizes = [];
      window.__settled = false;
      window.__painted = false;
      const stage = document.getElementById('stage');
      const f = document.getElementById('f');
      let expanded = false, savedInline = 420;
      window.addEventListener('message', e => {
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
    window.__hasShimmer = () => {
      const el = document.querySelector(".lh-marimo-status .lh-marimo-shimmer");
      return Boolean(el && !el.hidden);
    };
    </script></body></html>`;

  hostServer = http.createServer((req, res) => {
    if (req.url === "/main.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(fs.readFileSync(join(DIST_DIR, "main.js"))); return; }
    if (req.url === "/styles.css") { res.writeHead(200, { "content-type": "text/css" }); res.end(fs.readFileSync(join(DIST_DIR, "styles.css"))); return; }
    if (req.url === "/shimmer") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(shimmerHtml); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(hostHtml());
  });
  await new Promise(r => hostServer.listen(0, "127.0.0.1", r));
  const hostPort = hostServer.address().port;

  const profile = join(dir, "chrome");
  chrome = spawn(chromePath, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank",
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

  const cdp = new CDP(wsUrl);
  await cdp.open();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  async function childContext() {
    const tree = await cdp.send("Page.getFrameTree");
    const child = tree.frameTree.childFrames?.[0]?.frame;
    if (!child) throw new Error("Child iframe not found");
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: child.id, worldName: "lh-probe" });
    return executionContextId;
  }

  async function openInIframe(name, width, theme) {
    currentTheme = theme;
    currentNbUrl = `${st.baseUrl}/nb/${slugs[name]}/?embed=true&show-chrome=false&inline=1&theme=${theme}`;
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 920, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${hostPort}/` });
    for (let i = 0; i < 120; i++) {
      const done = await cdp.eval(`Boolean(window.__settled)`);
      if (done) break;
      await delay(150);
    }
    await delay(500);
    const ctxId = await childContext();
    return ctxId;
  }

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

    // Drag cutoff across all 3 cue thresholds inside the live auto-height iframe
    const frameOrigin = await cdp.eval(`(() => { const r = document.getElementById('f').getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);
    const paramBox = await cdp.eval(`(() => {
      for (const aw of document.querySelectorAll("marimo-anywidget")) {
        const els = aw.shadowRoot?.querySelectorAll("[role=button], button, [tabindex], span") ?? [];
        const el = [...els].find(e => e.textContent?.trim() === "44" && e.getBoundingClientRect().width > 0);
        if (el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
      }
      return null;
    })()`, ctx);
    let plotSpan = 999, dlSpan = 999, cuesSeen = 0;
    if (paramBox) {
      const plotHs = [], dlTops = [], cues = new Set();
      const sample = async () => {
        const s = await cdp.eval(`(() => {
          const r = document.querySelector('[data-lh-pane="right"]');
          const p = document.querySelector('marimo-plotly')?.getBoundingClientRect();
          const dl = r?.querySelector('dl')?.getBoundingClientRect();
          const cue = r?.querySelector('.markdown')?.textContent?.trim()?.slice(0, 20) ?? '';
          return { plotH: Math.round(p?.height ?? 0), dlTop: Math.round(dl?.top ?? 0), cue };
        })()`, ctx);
        plotHs.push(s.plotH); dlTops.push(s.dlTop); if (s.cue) cues.add(s.cue);
      };
      const px = frameOrigin.x + paramBox.x, py = frameOrigin.y + paramBox.y;
      await sample();
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: px, y: py, button: "left", clickCount: 1 });
      for (const dx of [-110, 0, 140, 220, -90, 0]) {
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px + dx, y: py, buttons: 1 });
        await delay(140);
        await sample();
      }
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: px, y: py, button: "left", clickCount: 1 });
      await delay(450);
      await sample();
      plotSpan = Math.max(...plotHs) - Math.min(...plotHs);
      dlSpan = Math.max(...dlTops) - Math.min(...dlTops);
      cuesSeen = cues.size;
    }
    record(`spokes@${width}/${theme}`, {
      idleResizesZero: idleResizes === 0,
      postCollapseResizesZero: postCollapseResizes === 0,
      dragCuesChanged: cuesSeen >= 2,
      dragPlotJitterZero: plotSpan === 0,
      dragReadoutJitterZero: dlSpan === 0,
    });
  }

  // 2. Magnus: horizontal tab shift + multiline <br> x-tick/axis-title collision + idle stability
  for (const [width, theme] of [[360, "dark"], [840, "dark"], [1024, "dark"], [1440, "dark"], [1024, "light"]]) {
    const ctx = await openInIframe("magnus", width, theme);
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const idleResizes = await cdp.eval(`window.__resizes.length`);

    const axisGap = await cdp.eval(`(() => {
      let minGap = 999;
      for (const p of document.querySelectorAll('marimo-plotly')) {
        const sr = p.shadowRoot;
        const xt = sr?.querySelector('.g-xtitle text, .xtitle')?.getBoundingClientRect();
        const ticks = [...(sr?.querySelectorAll('.xtick text') ?? [])].map(t => t.getBoundingClientRect()).filter(r => r.height > 0);
        if (xt && xt.height > 0 && ticks.length) {
          const gap = xt.top - Math.max(...ticks.map(r => r.bottom));
          if (gap < minGap) minGap = gap;
        }
      }
      return Math.round(minGap * 10) / 10;
    })()`, ctx);

    // Click second tab ("3D Surface") and back, measure [role="tab"] horizontal shift
    let tabShiftPx = 0;
    if (width >= 840) {
      const beforeX = await cdp.eval(`(() => {
        const t = document.querySelector('marimo-tabs')?.shadowRoot?.querySelector('[role="tab"]');
        return t ? Math.round(t.getBoundingClientRect().left) : null;
      })()`, ctx);
      await cdp.eval(`(() => {
        const tabs = [...(document.querySelector('marimo-tabs')?.shadowRoot?.querySelectorAll('[role="tab"]') ?? [])];
        tabs[1]?.click();
      })()`, ctx);
      await delay(500);
      const afterX = await cdp.eval(`(() => {
        const t = document.querySelector('marimo-tabs')?.shadowRoot?.querySelector('[role="tab"]');
        return t ? Math.round(t.getBoundingClientRect().left) : null;
      })()`, ctx);
      tabShiftPx = beforeX != null && afterX != null ? Math.abs(afterX - beforeX) : 999;
    }
    record(`magnus@${width}/${theme}`, {
      idleResizesZero: idleResizes === 0,
      axisOverlapClear: axisGap >= 2,
      tabHorizontalShiftZero: tabShiftPx <= 1,
    });
  }

  // 3. Spline/ScatterWidget: dark & light slider contrast >= 3.0:1 + idle stability
  for (const theme of ["dark", "light"]) {
    const ctx = await openInIframe("spline", 840, theme);
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const idleResizes = await cdp.eval(`window.__resizes.length`);
    const sliderInfo = await cdp.eval(`(() => {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--lh-bg').trim() || getComputedStyle(document.body).backgroundColor;
      const out = [];
      for (const aw of document.querySelectorAll('marimo-anywidget')) {
        for (const inp of aw.shadowRoot?.querySelectorAll('input[type="range"]') ?? []) {
          const cs = getComputedStyle(inp);
          if (parseFloat(cs.opacity) === 0 || inp.getBoundingClientRect().width === 0) continue;
          out.push({ bg, track: cs.backgroundColor });
        }
      }
      return out;
    })()`, ctx);
    let minRatio = 99;
    for (const s of sliderInfo) {
      const c1 = parseRgb(s.bg) ?? (theme === "dark" ? [20, 20, 20] : [252, 252, 250]);
      const c2 = parseRgb(s.track);
      if (c2) minRatio = Math.min(minRatio, contrast(c1, c2));
      else minRatio = 0;
    }
    record(`spline@840/${theme}`, {
      idleResizesZero: idleResizes === 0,
      sliderFound: sliderInfo.length > 0,
      sliderContrastAtLeast3: minRatio >= 3.0,
    });
  }

  // 4. Code Lab: zero horizontal scroll at 840 px + idle stability
  {
    const ctx = await openInIframe("codelab", 840, "dark");
    await cdp.eval(`window.__resizes.length = 0`);
    await delay(2500);
    const idleResizes = await cdp.eval(`window.__resizes.length`);
    const overflow = await cdp.eval(`(() => {
      const walk = root => {
        const res = [];
        for (const el of root.querySelectorAll('.cm-scroller')) res.push(el.scrollWidth - el.clientWidth);
        for (const el of root.querySelectorAll('*')) if (el.shadowRoot) res.push(...walk(el.shadowRoot));
        return res;
      };
      const diffs = walk(document);
      return { count: diffs.length, maxOverflow: diffs.length ? Math.max(...diffs) : 999 };
    })()`, ctx);
    record("codelab@840/dark", {
      idleResizesZero: idleResizes === 0,
      editorFound: overflow.count > 0,
      zeroHorizontalScroll: overflow.maxOverflow <= 2,
    });
  }

  cdp.close();
  console.log(JSON.stringify({ totalChecks: report.length, violations, report }, null, 2));
  if (violations.length) process.exitCode = 1;
} finally {
  chrome?.kill();
  hostServer?.close();
  await runtime.dispose();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
