import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import * as fs from "node:fs";
import { get } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import type { PluginBackendContext, PluginTools } from "learnharness-plugin-api";
import { activate } from "../src/backend.ts";
import { DEFAULT_SETTINGS, MAX_CODE_BYTES, RPC_OPS, TOOL_NAMES, TOPICS, buildNotebookUrl,
  isMarimoToolDetails, isValidRouteSlug, isValidVisualizerId, normalizePackageList,
  normalizeSettings, parseSettings, parseSettingsPatch, slugifyTitle, stripBom } from "../src/contract.ts";
import { normalizeNotebookSource } from "../src/notebook-ops.ts";
import { buildTeacherInstructions, getWidgetHelp } from "../src/instructions.ts";
import { MarimoRuntime, resolvePythonInstaller } from "../src/marimo-server.ts";
import { HOST_AUDIT_PY } from "../src/py-runtime.ts";
import { OWNER_SHUTDOWN_PY } from "../src/py-runtime.ts";
import { Store } from "../src/store.ts";

import { SAMPLE_ML_NOTEBOOK } from "./fixtures/sample-ml-notebook.ts";
import { checkRuntimeAdmission } from "./runtime-fixtures.ts";

function temp(t: TestContext) {
  const path = fs.mkdtempSync(join(tmpdir(), "lh-marimo-"));
  t.after(() => fs.promises.rm(path, { recursive: true, force: true, maxRetries: 5 }));
  return path;
}

const draft = { title: "Loss & Learning", summary: "Tune a rate", code: SAMPLE_ML_NOTEBOOK, packages: [], sessionId: "chat" };

test("virtual-file grace honors mixed media and module deadlines and bounds retired media", async () => {
  const source = fs.readFileSync(new URL("../src/py-runtime.ts", import.meta.url), "utf8");
  const patch = source.slice(source.indexOf("    _orig_vf_store ="), source.indexOf("except Exception as _vf_err:"));
  const code = String.raw`
import sys, threading, time
from unittest.mock import patch

if sys.argv[1] == 'installed':
    from marimo._runtime.virtual_file.storage import InMemoryStorage as _LHVirtualStorage
else:
    class _LHVirtualStorage:
        def __init__(self): self._storage = {}
        def store(self, key, buffer): self._storage[key] = buffer
        def remove(self, key): self._storage.pop(key, None)

with patch.object(threading.Thread, 'start'):
${patch}
storage = _LHVirtualStorage()
files = storage._storage
now = 0
def retire(key, data=b'content'):
    storage.store(key, data)
    storage.remove(key)

# Stop at the next sleep so mixed deadlines can be exercised without wall-clock races.
class Sleeping(Exception): pass
def sleep_for(seconds=None): raise Sleeping(seconds)
def next_wait():
    try: _evict_files()
    except Sleeping as wait: return wait.args[0]

with patch.object(time, 'monotonic', lambda: now), patch.object(_vf_changed, 'wait', sleep_for):
    retire('bundle.js')
    retire('theme.css')
    assert next_wait() == 15
    now = 1
    retire('old.png')
    retire('old.wav')
    retire('temp.bin')
    assert next_wait() == 5
    now = 5.99
    next_wait()
    assert set(files) == {'bundle.js', 'theme.css', 'old.png', 'old.wav'}
    now = 6
    assert next_wait() == 9
    assert set(files) == {'bundle.js', 'theme.css'}
    for i in range(33): retire(f'{i}.png')
    assert set(files) == {'bundle.js', 'theme.css'} | {f'{i}.png' for i in range(1, 33)}
    storage.shutdown([f'{i}.png' for i in range(1, 33)])
    block = bytes(8 * 1024 * 1024)
    retire('first.wav', block)
    retire('second.wav', block)
    assert 'first.wav' in files
    retire('third.png', b'x')
    assert set(files) == {'bundle.js', 'theme.css', 'second.wav', 'third.png'}
    storage.store('third.png', b'new')
    now = 11
    assert next_wait() == 4
    assert set(files) == {'bundle.js', 'theme.css', 'third.png'}
    now = 15
    assert next_wait() is None
    assert files == {'third.png': b'new'}
`;
  const python = process.env.LH_CHART_PYTHON;
  await promisify(execFile)(python || (process.platform === "win32" ? "python" : "python3"),
    ["-I", "-c", code, python ? "installed" : "fixture"], { timeout: 10_000, windowsHide: true });
});

test("layout audit accepts single-hero studios and warns only for collapsed walkthroughs", async () => {
  const script = `
import ast, re
${HOST_AUDIT_PY}
def audit(body):
    return audit_layout_quality(ast.parse('@app.cell\\ndef _():\\n    ' + body.replace('\\n', '\\n    ')))
for control in ('lh_board()', 'lh_compare(a, b)', 'lh_steps()', 'lh_code_lab("pass")', 'lh_formula("x")'):
    errors, notes = audit(f'lh_title("Why?")\\nw = {control}\\nmo.hstack([w, lh_plotly(go.Figure(go.Surface()))])')
    assert not errors and not any('[unfinished]' in n for n in notes), (control, errors, notes)
for output in ('mo.ui.anywidget(FormulaAnimation())', 'lh_steps()', 'trace'):
    errors, notes = audit('trace = lh_steps()\\nmo.accordion({"Steps": ' + output + '})')
    assert not errors and any('[expanded-derivations]' in n for n in notes), (errors, notes)
_, notes = audit('trace = lh_steps()\\nmo.accordion({"Rows": lh_table(trace.frames)})')
assert not any('[expanded-derivations]' in n for n in notes), notes
_, notes = audit('lh_title("Why?")\\nlh_plotly(go.Figure())')
assert any('[unfinished]' in n and 'second linked view' in n and 'lh_metrics' in n for n in notes), notes
`;
  await promisify(execFile)(process.platform === "win32" ? "python" : "python3", ["-I", "-c", script], { windowsHide: true });
});

test("teacher prompt stays compact and routes concepts to specific widgets", () => {
  const routes = [
    /coefficient: lh_formula/, /angle: CircularSlider/, /matrix: mo\.ui\.matrix/, /else mo\.ui\.slider/, /map, geometry: lh_board/, /point on a chart: ChartPuck/,
    /maze: GridDraw/, /graph: EdgeDraw/, /clusters, classifier: ScatterWidget/, /field, kernel: HeatmapSelect/, /curve: SplineDraw, BezierCurve/,
    /spatial motion: Plotly 3D or ThreeWidget/, /one step slider drives both views/, /lh_steps beside a chart/, /images: lh_compare/, /sound: mo\.audio/,
    /derivation: FormulaAnimation/, /prior: TangleDistribution/, /subgroups: mo\.ui\.altair_chart/, /many features: ParallelCoordinates/, /order: SortableList/,
    /an instrument to play with, not a page to read/, /color only terms with a matching trace/, /Two linked views of a real model/, /marimo_widget_help\(\["example"\]\)/,
  ];
  for (const preferOverDemo of [true, false]) {
    const prompt = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    assert.ok(prompt.length <= 2500, `${prompt.length} characters`);
    assert.match(prompt, /plain Python cells split by "# %%"/);
    assert.doesNotMatch(prompt, /failed draft/, "the failure reply already says how to fix one");
    // Rules the plugin applies or checks itself must not cost standing tokens.
    assert.doesNotMatch(prompt, /@app\.cell|return tuples|n_jobs|mo\.cache|anywidget|import marimo|if\/else/);
    assert.ok(prompt.includes("marimo_visualize"));
    assert.equal(prompt.includes("ALWAYS call `marimo_visualize` instead of the built-in `demo`"), preferOverDemo);
    for (const route of routes) assert.match(prompt, route);
    assert.match(prompt, /ask for each CamelCase widget or lh_board you use/);
    assert.match(prompt, /Fixed axis ranges/);
  }
});

test("widget help resolves individual constructors and wrapper traits without unrelated recipes", () => {
  for (const name of [
    "ChartPuck", "GridDraw", "EdgeDraw", "HeatmapSelect", "ScatterWidget", "PlaySlider",
    "FormulaAnimation", "SplineDraw", "BezierCurve", "ThreeWidget", "ParallelCoordinates",
    "TangleDistribution", "TangleChoice", "TangleSlider", "mo.ui.matrix", "mo.ui.range_slider",
    "mo.ui.slider", "mo.ui.number", "mo.ui.data_editor", "mo.ui.form", "mo.ui.table", "mo.ui.altair_chart",
    "mo.image_compare", "mo.audio", "mo.state", "@mo.cache", "mo.lazy", "mo.callout",
  ]) {
    const help = getWidgetHelp([name]);
    assert.ok(help.includes(name), name);
    assert.doesNotMatch(help, /Available widgets:/);
  }
  for (const name of ["CircularSlider", "CircularRangeSlider", "SortableList"]) {
    const help = getWidgetHelp([`wigglystuff.${name}`]);
    assert.match(help, /w\.value\["value"\]/);
  }
  const formula = getWidgetHelp(["TangleLatex"]);
  assert.match(formula, /raw string.*55 visible chars.*w\.values.*w\.dragging.*ghost curve.*w\.committed_values/);
  assert.ok(formula.includes('theme="dark" if lh_dark() else "light"'));
  assert.doesNotMatch(formula, /Plotly|mo\.stat/);
  assert.match(getWidgetHelp(["mo.stat"]), /mo\.hstack.*caption=.*caption=.*mo\.callout.*concise/);
  assert.match(getWidgetHelp(["mo.ui.form"]), /f\.value is not None/);
});

test("predict and reference recipes are portable and fetched on demand", () => {
  const index = getWidgetHelp();
  assert.match(index, /^Available widgets: formula, example, choose, chartpuck/);
  assert.doesNotMatch(index, /Skip prediction and explore/);
  assert.match(getWidgetHelp(["assessment"]), /Skip prediction and explore/);
  assert.match(getWidgetHelp(["prediction"]), /never send the prediction automatically/);
  assert.match(getWidgetHelp(["reference"]), /identical axes/);
});

test("resolvePythonInstaller prefers uv and falls back to Python 3.10+ venv/pip across platforms", () => {
  const uvPreferred = resolvePythonInstaller({
    platform: "linux",
    probe: (cmd, args) => cmd === "uv" && args[0] === "--version",
  });
  assert.deepEqual(uvPreferred, { kind: "uv", executable: "uv" });

  const winPip = resolvePythonInstaller({
    disableUv: true,
    platform: "win32",
    probe: (cmd, args) => cmd === "py" && args[0] === "-3.12",
  });
  assert.deepEqual(winPip, { kind: "pip", executable: "py", prefixArgs: ["-3.12"] });

  const posixPip = resolvePythonInstaller({
    disableUv: true,
    platform: "darwin",
    probe: (cmd) => cmd === "python3",
  });
  assert.deepEqual(posixPip, { kind: "pip", executable: "python3", prefixArgs: [] });

  const missing = resolvePythonInstaller({
    disableUv: true,
    platform: "linux",
    probe: () => false,
  });
  assert.equal(missing, null);
});

test("normalization preserves prose, existing definitions and dependencies", () => {
  const prose = "```py\n@app.cell\ndef _():\n    return\n```\nComment\n```python\npass\n```";
  assert.equal(normalizeNotebookSource(prose).code, prose);
  assert.equal(normalizeNotebookSource("Notes:\n" + prose).code, "Notes:\n" + prose);
  const interpolated = normalizeNotebookSource('@app.cell\ndef _():\n    f"Theme: {lh_dark()}"\n    return');
  assert.match(interpolated.code, /def _\(lh_dark\):/);
  for (const language of ["", "py", "python"]) {
    assert.match(normalizeNotebookSource(`\ufeff  \`\`\`${language}\r\nx = 1\r\n\`\`\`  `).code, /@app\.cell\ndef _\(\):\n    x = 1\n    return x,/);
  }
  const source = `import marimo
app = marimo.App(
    width="full",
)

@app.cell
def _():
    def lh_dark():
        return True
    return (lh_dark,)

@app.cell(hide_code=True)
def _(a, b):
    # lh_plotly()
    _example = """lh_graph_from(w)"""
    _x = lh_palette()
    return

@app.cell
def _(lh_dark):
    lh_dark()
    return

if __name__ == '__main__':
    app.run()
`;
  const { code } = normalizeNotebookSource(source);
  assert.match(code, /def _\(lh_dark\):\n    def lh_palette/);
  assert.match(code, /def _\(a, b, lh_palette\):/);
  assert.doesNotMatch(code, /def lh_(plotly|graph_from)|lh_dark, lh_dark/);
  assert.equal(code.match(/def lh_dark/g)?.length, 1);
  assert.equal(code.match(/app\.run\(\)/g)?.length, 1);
  assert.deepEqual(normalizeNotebookSource(code), { code, normalized: [] });
  assert.equal(normalizeNotebookSource(SAMPLE_ML_NOTEBOOK).code, SAMPLE_ML_NOTEBOOK);
});

test("contract guards Python inputs, identifiers and settings bounds", () => {
  assert.equal(stripBom("\ufeffimport marimo"), "import marimo");
  assert.deepEqual(normalizePackageList([" NumPy ", "numpy", "scikit-learn"]), ["numpy", "scikit-learn"]);
  for (const name of ["--index-url", "-r file", "foo;echo", "a..b", "x==2", "../x", "https://example.org"]) {
    assert.throws(() => normalizePackageList([name]), /Invalid/);
  }
  assert.throws(() => normalizePackageList(Array.from({ length: 9 }, (_, i) => `a${i}`)), /Too many/);
  for (const key of ["../file", "x", "foo.py", "A/B", "a".repeat(82)]) {
    assert.equal(isValidVisualizerId(key), false);
    assert.equal(isValidRouteSlug(key), false);
  }
  assert.equal(slugifyTitle("Loss & Learning"), "loss-learning");
  assert.equal(slugifyTitle("---"), "visualizer");
  assert.throws(() => parseSettings({ version: 2 }));
  for (const sessionTtlSeconds of [29, 3601, NaN]) assert.throws(() => parseSettingsPatch({ sessionTtlSeconds }));
  assert.deepEqual(parseSettingsPatch({ sessionTtlSeconds: 30 }), { sessionTtlSeconds: 30 });
});

test("retired assessment and sidebar settings are ignored on load and omitted on save", t => {
  const dir = temp(t);
  const file = join(dir, "settings.json");
  const preferences = { trustLocalPython: false, allowedExtraPackages: [], themeMode: "dark", includeCode: false, preferOverDemo: true, sessionTtlSeconds: 90 };
  const { trustLocalPython: _trust, allowedExtraPackages: _allow, ...legacyOnly } = preferences;
  const legacy = { ...legacyOnly, version: 1, revision: 5, enableSaddleAssessment: true, showLabInSidebar: true, autoOpenSidePanel: "invalid", defaultHeightPx: 500 };
  assert.deepEqual(normalizeSettings(legacy), preferences);
  fs.writeFileSync(file, JSON.stringify(legacy));
  const store = new Store(dir);
  assert.deepEqual(store.loadSettings(), { ...preferences, version: 1, revision: 5 });
  store.saveSettings({ themeMode: "light" });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { ...preferences, themeMode: "light", version: 1, revision: 6 });
});

test("store preserves revision files across updates, deletes all revisions, and refuses corrupt settings", t => {
  const dir = temp(t);
  const store = new Store(dir);
  assert.deepEqual(store.loadSettings(), DEFAULT_SETTINGS);
  store.saveSettings({ themeMode: "dark" });
  assert.deepEqual(new Store(dir).loadSettings(), { ...DEFAULT_SETTINGS, themeMode: "dark", revision: 1 });
  const first = store.createVisualizer(draft);
  const other = store.createVisualizer(draft);
  const next = store.updateVisualizer(first.id, { title: "Renamed", code: "# revision 2" });
  assert.equal(next.revision, 2);
  assert.notEqual(first.routeSlug, next.routeSlug);
  assert.equal(fs.readFileSync(join(store.notebooks, first.file), "utf8"), draft.code);
  assert.deepEqual(new Store(dir).getVisualizerWithSource(first.id), { ...next, code: "# revision 2" });
  store.deleteVisualizer(first.id);
  assert.deepEqual(fs.readdirSync(store.notebooks), [other.file]);
  assert.deepEqual(store.listVisualizers(), [other]);
  assert.equal(fs.readdirSync(dir).some(name => name.includes(".tmp-")), false);
  const file = join(dir, "settings.json");
  for (const bad of ["{", '{"version":2}', '{"version":1,"revision":0,"includeCode":"oops"}']) {
    fs.writeFileSync(file, bad);
    assert.throws(() => store.saveSettings({ includeCode: false }));
    assert.equal(fs.readFileSync(file, "utf8"), bad);
  }
});

test("an orphaned v2 notebook cannot wedge a committed v1 update", t => {
  const dir = temp(t);
  const store = new Store(dir);
  const first = store.createVisualizer(draft);
  const orphan = first.file.replace(/-v1\.py$/, "-v2.py");
  fs.writeFileSync(join(store.notebooks, orphan), "# interrupted update");
  const recovered = new Store(dir);
  assert.equal(recovered.getVisualizerWithSource(first.id).code, draft.code);
  const next = recovered.updateVisualizer(first.id, { code: "# recovered" });
  assert.equal(next.file, orphan);
  assert.equal(next.revision, 2);
  assert.equal(new Store(dir).getVisualizerWithSource(first.id).code, "# recovered");
  assert.equal(fs.readFileSync(join(store.notebooks, first.file), "utf8"), draft.code);
  assert.deepEqual(fs.readdirSync(store.notebooks).sort(), [first.file, orphan]);
});

test("deletion commits the index even if a revision cannot be unlinked", t => {
  const dir = temp(t);
  const store = new Store(dir);
  const item = store.createVisualizer(draft);
  const next = store.updateVisualizer(item.id, { code: "# revision 2" });
  const blocked = join(store.notebooks, item.file);
  fs.unlinkSync(blocked);
  fs.mkdirSync(blocked);
  const warning = t.mock.method(console, "warn", () => {
    assert.deepEqual(new Store(dir).listVisualizers(), [], "index must already be committed during cleanup");
  });
  store.deleteVisualizer(item.id);
  assert.equal(warning.mock.callCount(), 1);
  assert.deepEqual(new Store(dir).listVisualizers(), []);
  assert.ok(fs.statSync(blocked).isDirectory());
  assert.equal(fs.existsSync(join(store.notebooks, next.file)), false);
});

test("untrusted index paths and directory links cannot escape notebooks", t => {
  const dir = temp(t);
  const store = new Store(dir);
  const item = store.createVisualizer(draft);
  const outside = join(dir, "outside.py");
  fs.writeFileSync(outside, "untouched");
  fs.writeFileSync(join(dir, "visualizers.json"), JSON.stringify({ version: 1, items: [{ ...item, file: "../outside.py" }] }));
  assert.throws(() => store.getVisualizerWithSource(item.id), /unsafe/i);
  assert.throws(() => store.deleteVisualizer(item.id), /unsafe/i);
  assert.equal(fs.readFileSync(outside, "utf8"), "untouched");
  const other = temp(t);
  fs.symlinkSync(dir, join(other, "notebooks"), "junction");
  assert.throws(() => new Store(other), /unsafe/i);
});

test("activation, validation retry, update, read, sample, instructions and idempotent deactivation", async t => {
  const handlers = new Map<string, (input: unknown) => unknown>();
  const events: string[] = [];
  let tools: PluginTools | undefined;
  let instructions = "";
  let cleanup!: () => void | Promise<void>;
  const ctx = {
    dataDirectory: temp(t), signal: new AbortController().signal,
    cleanup(fn) { cleanup = fn; },
    registerInstructions(value) { instructions = value.text; return () => { instructions = ""; }; },
    registerTools(value) { tools = value; return () => { tools = undefined; }; },
    handle(name, handler) { handlers.set(name, handler); return () => { handlers.delete(name); }; },
    events: { emit(topic: string) { events.push(topic); }, on() { return () => {}; } },
  } satisfies Partial<PluginBackendContext>;
  const normalize = t.mock.method(MarimoRuntime.prototype, "normalizeCode", async (raw: string) => normalizeNotebookSource(raw));
  const validate = t.mock.method(MarimoRuntime.prototype, "validateCode", async (code: string) => /\bbroken\b/.test(code)
    ? { ok: false, stage: "runtime", error: "NameError", warnings: [], durationMs: 1 }
    : { ok: true, warnings: [], durationMs: 10 });
  const dispose = activate(ctx as Partial<PluginBackendContext> as PluginBackendContext);
  try {
    assert.deepEqual([...handlers.keys()].sort(), Object.values(RPC_OPS).sort());
    assert.match(instructions, /local python execution is off/i);
    await t.test("idle server settings persist without starting Python", async () => {
      await handlers.get(RPC_OPS.updateSettings)!({ patch: { preferOverDemo: false, includeCode: false, sessionTtlSeconds: 300 } });
      const saved = new Store(ctx.dataDirectory).loadSettings();
      assert.equal(saved.includeCode, false);
      assert.equal(saved.sessionTtlSeconds, 300);
      assert.equal(fs.existsSync(join(ctx.dataDirectory, ".venv")), false);
      assert.deepEqual(events, [TOPICS.settingsChanged]);
    });
    assert.doesNotMatch(instructions, /ALWAYS call `marimo_visualize` instead of the built-in `demo`/);
    assert.deepEqual(tools!.agents, ["teacher", "practice"]);
    const available = tools!.create({ chatId: "chat", agent: "teacher" });
    const invoke = (name: string, args: object) => available.find(tool => tool.name === name)!.execute("call", args);
    const call = (code: string) => invoke(TOOL_NAMES.visualize, { ...draft, code });
    await assert.rejects(call("pass"), /local python is off/i);
    assert.throws(() => handlers.get(RPC_OPS.ensureReady)!(undefined), /local python is off/i);
    assert.throws(() => handlers.get(RPC_OPS.restart)!(undefined), /local python is off/i);
    await assert.rejects(invoke(TOOL_NAMES.installPackage, { packages: ["numpy"] }), /local python is off/i);
    // Discard is a local, idempotent pointer operation, not permission to run Python.
    await handlers.get(RPC_OPS.discardStagedPackages)!(undefined);
    assert.equal(fs.existsSync(join(ctx.dataDirectory, ".venv")), false);
    // The explicit host-side grant, not the agent, enables execution.
    await handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: true } });
    assert.match(instructions, /marimo_visualize/);
    await t.test("a maintenance failure still publishes saved settings and withdraws execution instructions", async () => {
      const before = events.filter(topic => topic === TOPICS.settingsChanged).length;
      const status = (await handlers.get(RPC_OPS.getState)!(undefined) as { runtime: MarimoRuntime["status"] }).runtime;
      const batch = t.mock.getter(MarimoRuntime.prototype, "status", () => ({ ...status, pendingPackages: ["old-fixture"] }));
      const fail = t.mock.method(MarimoRuntime.prototype, "updateSettings", async () => { throw new Error("pointer write failed"); });
      try {
        await assert.rejects(handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: false } }) as Promise<unknown>,
          /preferences saved.*retry discard staged packages/i);
        const snapshot = await handlers.get(RPC_OPS.getState)!(undefined) as { settings: typeof DEFAULT_SETTINGS; runtime: MarimoRuntime["status"] };
        assert.equal(snapshot.settings.trustLocalPython, false);
        assert.deepEqual(snapshot.runtime.pendingPackages, ["old-fixture"]);
        assert.equal(events.filter(topic => topic === TOPICS.settingsChanged).length, before + 1);
        assert.match(instructions, /local python execution is off/i);
        await assert.rejects(call("pass"), /local python is off/i);
      } finally { batch.mock.restore(); fail.mock.restore(); }
      await handlers.get(RPC_OPS.discardStagedPackages)!(undefined);
      await handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: true } });
    });
    await t.test("removing an approved staged name refuses restart before touching the active runtime", async () => {
      await handlers.get(RPC_OPS.updateSettings)!({ patch: { allowedExtraPackages: ["reviewed-extra"] } });
      const state = { ...((await handlers.get(RPC_OPS.getState)!(undefined)) as { runtime: MarimoRuntime["status"] }).runtime,
        pendingPackages: ["reviewed_extra"] };
      const readStatus = t.mock.getter(MarimoRuntime.prototype, "status", () => state);
      const restart = t.mock.method(MarimoRuntime.prototype, "restart", async () => state);
      try {
        // Submit revoke and restart in the same turn; the RPC must observe queued policy.
        const revoke = handlers.get(RPC_OPS.updateSettings)!({ patch: { allowedExtraPackages: [] } });
        const attempt = handlers.get(RPC_OPS.restart)!(undefined) as Promise<unknown>;
        await revoke; await assert.rejects(attempt, /not approved/i);
        assert.equal(restart.mock.callCount(), 0);
        await handlers.get(RPC_OPS.updateSettings)!({ patch: { allowedExtraPackages: ["reviewed-extra"] } });
        await handlers.get(RPC_OPS.restart)!(undefined);
        assert.equal(restart.mock.callCount(), 1);
      } finally {
        readStatus.mock.restore(); restart.mock.restore();
        await handlers.get(RPC_OPS.updateSettings)!({ patch: { allowedExtraPackages: [] } });
      }
    });
    await assert.rejects(invoke(TOOL_NAMES.installPackage, { packages: ["not-in-policy"] }), /not approved/i);
    await assert.rejects(invoke(TOOL_NAMES.visualize, { ...draft, packages: ["not-in-policy"] }), /not approved/i);
    assert.equal(normalize.mock.callCount(), 0);
    await assert.rejects(call("é".repeat(MAX_CODE_BYTES / 2 + 1)), /bytes/);
    await assert.rejects(call("@app.cell\ndef _():\n    lh_palette()\n    return\n#".padEnd(MAX_CODE_BYTES)), /bytes/);
    const help = await invoke(TOOL_NAMES.widgetHelp, { widgets: ["ScatterWidget", "mo.ui.altair_chart", "PLAYSLIDER"] });
    const recipes = JSON.stringify(help.content);
    assert.match(recipes, /w\.data_as_X_y/);
    assert.match(recipes, /chart_selection=\\?"interval\\?"/);
    assert.match(recipes, /interval_ms=200/);
    assert.doesNotMatch(recipes, /ChartPuck/);
    assert.match(JSON.stringify((await invoke(TOOL_NAMES.widgetHelp, {})).content), /Available widgets: formula, example, choose, chartpuck/);
    assert.equal(validate.mock.callCount(), 0);
    assert.equal(fs.existsSync(join(ctx.dataDirectory, ".venv")), false);
    await assert.rejects(invoke(TOOL_NAMES.installPackage, { packages: ["-U"] }), /Invalid/);
    const failed = await call("\ufeffbroken");
    assert.deepEqual(failed.details, { error: "NameError", stage: "runtime" });
    assert.match(JSON.stringify(failed.content), /visualizerId \\"draft\\" and one edit/);
    assert.deepEqual(new Store(ctx.dataDirectory).listVisualizers(), []);
    // The failed source is kept: one edit finishes the lesson without sending it again.
    await assert.rejects(tools!.create({ chatId: "other-chat", agent: "practice" }).find(t => t.name === TOOL_NAMES.update)!.execute("x", { visualizerId: "draft", edit: { before: "a", after: "b" } }), /no failed draft/);
    const { details } = await invoke(TOOL_NAMES.update, { visualizerId: "draft", edit: { before: "broken", after: "lh_palette()" } });
    await assert.rejects(invoke(TOOL_NAMES.update, { visualizerId: "draft", edit: { before: "a", after: "b" } }), /no failed draft/);
    assert.ok(isMarimoToolDetails(details));
    const visualizerId = details.visualizerId;
    await invoke(TOOL_NAMES.update, { visualizerId, expectedRevision: 1, code: "broken" });
    assert.equal(new Store(ctx.dataDirectory).getVisualizer(visualizerId).revision, 1);
    const replacement = "@app.cell\ndef _():\n    # new\n    lh_palette()\n    return";
    const updated = await invoke(TOOL_NAMES.update, { visualizerId, expectedRevision: 1, code: replacement });
    const persisted = new Store(ctx.dataDirectory).getVisualizerWithSource(visualizerId).code;
    assert.equal(persisted, validate.mock.calls.at(-1)!.arguments[0]);
    assert.match(persisted, /def _\(lh_palette\):/);
    assert.ok(isMarimoToolDetails(updated.details));
    assert.equal(updated.details.revision, 2);
    assert.match(JSON.stringify((await invoke(TOOL_NAMES.read, { visualizerId })).content), /# new/);
    const foreign = tools!.create({ chatId: "other-chat", agent: "practice" });
    for (const name of [TOOL_NAMES.read, TOOL_NAMES.update]) {
      await assert.rejects(foreign.find(t => t.name === name)!.execute("x", { visualizerId, expectedRevision: 2, code: "pass" }), /not found in this chat/i);
    }
    await assert.rejects(invoke(TOOL_NAMES.update, { visualizerId, expectedRevision: 1, code: "pass" }), /stale revision/i);
    await assert.rejects(invoke(TOOL_NAMES.update, { visualizerId, expectedRevision: 2, edit: { before: "def ", after: "bad" } }), /exactly once/i);
    assert.throws(() => handlers.get(RPC_OPS.deleteVisualizer)!({ id: visualizerId, expectedRevision: 2 }), /turn off/i);
    const patched = await invoke(TOOL_NAMES.update, { visualizerId, expectedRevision: 2, edit: { before: "# new", after: "# changed" } });
    assert.ok(isMarimoToolDetails(patched.details));
    assert.equal(patched.details.revision, 3);
    const historic = await handlers.get(RPC_OPS.getSource)!({ id: visualizerId, expectedRevision: 2 }) as { code: string; revision: number };
    assert.equal(historic.code, persisted); assert.equal(historic.revision, 2);
    const windowed = await invoke(TOOL_NAMES.read, { visualizerId, revision: 2, startLine: 1, lineCount: 1 });
    assert.deepEqual(windowed.content[0], { type: "text", text: `${JSON.stringify(windowed.details)}\n${persisted.split("\n")[0]}` });
    const sample = await call(SAMPLE_ML_NOTEBOOK);
    assert.ok(isMarimoToolDetails(sample.details));
    const store = new Store(ctx.dataDirectory);
    const saved = store.getVisualizerWithSource(sample.details.visualizerId);
    assert.equal(saved.sessionId, "chat");
    assert.equal(saved.code, SAMPLE_ML_NOTEBOOK);
    assert.deepEqual(await handlers.get(RPC_OPS.getSource)!({ id: saved.id }), saved);
    // Simulate a noncooperative validation adapter. A trust revocation must
    // still prevent committing even when that adapter reports success.
    let entered!: () => void, finish!: () => void;
    const started = new Promise<void>(r => { entered = r; });
    const paused = new Promise<void>(r => { finish = r; });
    validate.mock.mockImplementationOnce(async () => { entered(); await paused; return { ok: true, warnings: [], durationMs: 10 }; });
    const interrupted = invoke(TOOL_NAMES.update, { visualizerId, expectedRevision: 3, edit: { before: "# changed", after: "# revoked" } });
    await started;
    await handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: false } });
    finish(); await assert.rejects(interrupted, { name: "AbortError" });
    assert.equal(store.getVisualizer(visualizerId).revision, 3);
    assert.deepEqual(await handlers.get(RPC_OPS.pruneRevisions)!(undefined), { removed: 0, retained: 4, errors: 0 });
    assert.throws(() => handlers.get(RPC_OPS.deleteVisualizer)!({ id: visualizerId, expectedRevision: 1 }), /revision|conflict|stale/i);
    await handlers.get(RPC_OPS.deleteVisualizer)!({ id: saved.id, expectedRevision: 1 });
    await assert.rejects(invoke(TOOL_NAMES.read, { visualizerId: saved.id }), /not found/i);
    assert.deepEqual(store.listVisualizers().map(record => record.id), [visualizerId]);
    assert.deepEqual(events.filter(v => v !== TOPICS.runtimeStatus),
      [...Array<string>(8).fill(TOPICS.settingsChanged), TOPICS.visualizerCreated, TOPICS.visualizerUpdated,
        TOPICS.visualizerUpdated, TOPICS.visualizerCreated, TOPICS.settingsChanged, TOPICS.visualizerDeleted]);
  } finally { await cleanup(); await dispose(); }
  assert.equal(handlers.size, 0);
  assert.equal(tools, undefined);
  assert.equal(instructions, "");
});

test("a settings transition finishing after disposal cannot restore instructions or emit settings", async t => {
  let registered = 0, notifications = 0;
  let update!: (value: unknown) => unknown;
  const ctx = {
    dataDirectory: temp(t), signal: new AbortController().signal, cleanup() {},
    registerInstructions() { registered++; return () => { registered--; }; },
    registerTools() { return () => {}; },
    handle(name, handler) { if (name === RPC_OPS.updateSettings) update = handler; return () => {}; },
    events: { emit(topic: string) { if (topic === TOPICS.settingsChanged) notifications++; }, on() { return () => {}; } },
  } satisfies Partial<PluginBackendContext>;
  let begin!: () => void, finish!: () => void;
  const started = new Promise<void>(resolve=>{begin=resolve;});
  const gate = new Promise<void>(resolve=>{finish=resolve;});
  t.mock.method(MarimoRuntime.prototype,"updateSettings",async()=>{begin(); await gate;});
  const dispose = activate(ctx as Partial<PluginBackendContext> as PluginBackendContext);
  const transition = update({patch:{trustLocalPython:true}});
  await started;
  await dispose();
  finish();
  await transition;
  assert.equal(registered,0);
  assert.equal(notifications,0);
  new Store(ctx.dataDirectory).acquireActivationLease()();
});

test("real uv environment, single-flight ASGI, protected validation, sample route and restart", async t => {
  const dir = temp(t);
  const store = new Store(dir);
  const phases: string[] = [];
  const trustedSettings = { ...DEFAULT_SETTINGS, trustLocalPython: true };
  const runtime = new MarimoRuntime(dir, status => phases.push(status.phase), trustedSettings);
  try {
    const blocker = createServer();
    blocker.listen(38421, "127.0.0.1");
    try {
      await once(blocker, "listening");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
    const ownedPort = blocker.listening;
    const original = process.env.LH_TEST_API_KEY;
    process.env.LH_TEST_API_KEY = "test-only";
    const first = runtime.ensureStarted(trustedSettings);
    assert.equal(runtime.ensureStarted(trustedSettings), first);
    const status = await first.finally(() => {
      if (ownedPort) blocker.close();
      if (original === undefined) delete process.env.LH_TEST_API_KEY;
      else process.env.LH_TEST_API_KEY = original;
    });
    assert.notEqual(status.port, 38421, "an occupied preferred port must fall back to an ephemeral port");
    assert.equal(status.marimoVersion, "0.25.2");
    assert.ok(status.installedPackages.includes("numpy"));
    assert.ok(status.installedPackages.includes("networkx"));
    const base = status.baseUrl!;
    const workers = async () => {
      const response = await fetch(`${base}/lh-api/health`, { headers: { "X-LH-Secret": runtime["secret"] } });
      return await response.json() as { validatorCount: number; standbyPid: number | null };
    };
    const readyWorker = async () => {
      const until = Date.now() + 15_000;
      do {
        const { validatorCount, standbyPid } = await workers();
        assert.ok(validatorCount <= 1);
        if (standbyPid) return standbyPid;
        await delay(50);
      } while (Date.now() < until);
      assert.fail("standby did not finish preloading");
    };
    assert.equal((await workers()).validatorCount, 0, "no validator at boot");
    await t.test("rejected Host headers still receive perimeter protections", async () => {
      // fetch may replace Host with the URL's authority.
      const request = get(`${base}/lh-api/health`, { headers: { Host: "invalid.example" } });
      const [response] = await once(request, "response");
      response.resume();
      assert.equal(response.statusCode, 400);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.equal(response.headers["referrer-policy"], "no-referrer");
      assert.match(response.headers["content-security-policy"], /default-src 'none'/);
    });
    await t.test("private runtime route, source, request cancellation and bounded concurrency", () => checkRuntimeAdmission(runtime, base));
    await t.test("failed offline install keeps the same healthy server throughout", async () => {
      phases.length = 0;
      const fixture = "lh-marimo-nonexistent-test-distribution";
      await runtime.updateSettings({ ...trustedSettings, allowedExtraPackages: [fixture] });
      const offline = process.env.UV_OFFLINE;
      process.env.UV_OFFLINE = "1";
      try {
        await assert.rejects(runtime.installPackages([fixture]), /uv pip failed/);
      } finally {
        if (offline === undefined) delete process.env.UV_OFFLINE;
        else process.env.UV_OFFLINE = offline;
        await runtime.updateSettings(trustedSettings);
      }
      assert.ok(phases.every(phase => phase === "ready"));
      assert.deepEqual(runtime.status, status);
      assert.equal((await fetch(`${base}/lh-api/health`)).status, 200);
    });
    await t.test("queued abort and equivalent package names never launch uv", async () => {
      phases.length = 0;
      const cancel = new AbortController();
      const known = runtime.installPackages([" Scikit_Learn ", "scikit.learn"]);
      const pending = runtime.installPackages(["lh-marimo-cancelled-test"], cancel.signal);
      cancel.abort();
      await assert.rejects(pending, { name: "AbortError" });
      assert.deepEqual(await known, status);
      assert.deepEqual(phases, []);
    });
    const denied = await fetch(`${base}/lh-api/validate`, { method: "POST", body: "{}" });
    assert.equal(denied.status, 403);
    const cell = (name: string, arg: string, value: string) => `\n\n@app.cell\ndef _(${arg}):\n    ${name} = ${value}\n    return (${name},)\n`;
    const header = 'import marimo\n__generated_with = "0.25.2"\napp = marimo.App()\n';
    const health = async (url: string) => (await (await fetch(`${url}/lh-api/health`)).json()) as {
      pid: number;
    };
    if (process.platform === "win32") await t.test("native imports complete while the owner pipe stays open", async () => {
      const child = spawn(runtime["python"], ["-I", "-c", `
import sys, threading, time
${OWNER_SHUTDOWN_PY}
class Server:
    should_exit = False
    def run(self):
        def load():
            import numpy, scipy.linalg
            print('loaded', flush=True)
        threading.Thread(target=load, daemon=True).start()
        while not self.should_exit:
            time.sleep(.01)
class Validator:
    def shutdown(self): pass
serve_owned(Server(), Validator(), sys.stdin.buffer)
`], { windowsHide: true });
      const exited = once(child, "exit");
      try {
        const [output] = await once(child.stdout, "data", { signal: AbortSignal.timeout(8000) });
        assert.equal(String(output).trim(), "loaded");
        child.stdin.end("Q");
        assert.equal((await exited)[0], 73);
      } finally {
        if (child.exitCode === null) child.kill();
      }
    });
    await t.test("cold and preloaded single-use validations isolate each notebook", async () => {
      assert.equal((await workers()).validatorCount, 0, "normalization must not preload a validator");
      const code = (standbyPid?: number) => (header + `
@app.cell
def _():
    import builtins, os, sys, numpy, wigglystuff
    import plotly.graph_objects as go, plotly.io as pio
    assert not hasattr(builtins, '_lh_validation_marker')
    builtins._lh_validation_marker = True
    assert os.path.samefile(os.getcwd(), os.path.dirname(sys.argv[0]))
    assert sys.stdin.read() == ''
    ${standbyPid === undefined ? "" : `assert ${standbyPid} in (os.getpid(), os.getppid())`}
    assert not os.path.exists('prior-job')
    open('prior-job', 'w').close()
    import socket
    try:
        socket.getaddrinfo('example.invalid', 443)
    except PermissionError:
        pass
    else:
        raise AssertionError('offline guard was not installed')
    assert sys.flags.utf8_mode and sys.stdout.encoding == sys.stderr.encoding == 'utf-8'
    assert pio.to_json(go.Figure(data=[go.Scatter(x=[1], y=[2], mode='lines')], layout={'template': 'plotly_white'}))
    assert sys.flags.isolated and os.environ['OMP_NUM_THREADS'] == '1'
    assert 'LH_TEST_API_KEY' not in os.environ and 'LH_MARIMO_SECRET' not in os.environ
    assert os.environ['MPLBACKEND'] == 'Agg' and os.environ['PYTHONIOENCODING'] == 'utf-8'
    assert b'\\r\\r\\n' not in open(sys.argv[0], 'rb').read()
    go.Figure()
    return
`).replaceAll("\n", "\r\n");
      const cold = await runtime.validateCode(code());
      assert.ok(cold.ok, cold.ok ? "" : cold.error);
      // A Windows venv may put a launcher between the host and Python.
      const pid = await readyWorker();
      const warm = await runtime.validateCode(code(pid));
      assert.ok(warm.ok, warm.ok ? "" : warm.error);
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      t.diagnostic(`warm ${warm.durationMs}ms vs cold ${cold.durationMs}ms`);
      assert.ok(warm.durationMs <= cold.durationMs + 1000, "preloaded validation exceeded the scheduler allowance");
      await readyWorker();
      const premature = await runtime.validateCode(header + cell("x", "", "__import__('os')._exit(0)"));
      assert.ok(!premature.ok);
      assert.equal(premature.stage, "runtime");
      assert.match(premature.error, /completion receipt/);
      const failure = await runtime.validateCode(header + cell("x", "", "1 / 0"));
      assert.ok(!failure.ok);
      assert.equal(failure.stage, "runtime");
      assert.match(failure.error, /ZeroDivisionError/);
    });
    await t.test("validation strips credentials, preserves Python settings and kills timed-out descendants", async () => {
      const pidFile = join(dir, "descendant.pid");
      const standby = await readyWorker();
      const code = header + `
@app.cell
def _():
    import os, subprocess, sys, time
    assert 'LH_TEST_API_KEY' not in os.environ and 'LH_MARIMO_SECRET' not in os.environ
    assert os.environ['MPLBACKEND'] == 'Agg' and os.environ['PATH']
    try:
        subprocess.Popen([sys.executable, '-c', 'pass'])
    except PermissionError:
        pass
    else:
        raise AssertionError('notebook started a process')
    # On Windows the venv launcher starts this interpreter as its descendant.
    with open(${JSON.stringify(pidFile)}, 'w') as _file:
        _file.write(str(os.getpid()))
    time.sleep(15)
    return
`;
      const res = await fetch(`${base}/lh-api/validate`, { method: "POST",
        headers: { "X-LH-Secret": runtime["secret"], "Content-Type": "application/json" },
        body: JSON.stringify({ code, timeoutSeconds: 5 }) });
      const body = await res.json() as { error: string };
      assert.match(body.error, /timed out/);
      assert.throws(() => process.kill(standby, 0), { code: "ESRCH" });
      const pid = Number(fs.readFileSync(pidFile, "utf8"));
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    });
    await t.test("validation refuses network access from notebook code", async () => {
      const result = await runtime.validateCode(header + `
@app.cell
def _():
    import urllib.request
    urllib.request.urlopen('https://example.invalid/data.csv')
    return
`);
      assert.ok(!result.ok);
      assert.equal(result.stage, "runtime");
      assert.match(result.error, /Offline visualizer: network access is disabled/);
    });
    await t.test("validation notes sliders that change nothing or fail, and never blocks on them", async () => {
      const lesson = (result: string) => runtime.validateCode(header + cell("mo", "", "__import__('marimo')") +
        cell("level", "mo", "mo.ui.slider(0, 20, value=8)") + `
@app.cell
def _(level, mo):
    mo.md(f"Result: {${result}}")
    return
`);
      const notes = async (result: string) => {
        const checked = await lesson(result);
        assert.ok(checked.ok, checked.ok ? "" : checked.error);
        return checked.warnings.join("\n");
      };
      assert.match(await notes("min(level.value, 1)"), /\[inert-control\].*'level'.*changes only once/);
      assert.match(await notes("1 / level.value"), /\[slider-error\].*'level' = 0 fails with ZeroDivisionError/);
      assert.doesNotMatch(await notes("level.value ** 2"), /Interaction note/);
    });
    for (const [stage, code] of [
      ["syntax", "def ("], ["marimo", "import marimo\n"],
      ["marimo", header + cell("x", "", "1") + cell("x", "", "2")],
      ["marimo", header + cell("x", "y", "y") + cell("y", "x", "x")],
      ["runtime", header + cell("x", "", "1 / 0")],
    ] as const) {
      const result = await runtime.validateCode(code);
      assert.ok(!result.ok);
      t.diagnostic(`${stage}: ${result.durationMs} ms · ${result.error.slice(-110)}`);
      assert.equal(result.stage, stage, JSON.stringify(result));
      assert.equal(result.ok, false);
    }
    await t.test("portable helpers pass marimo lint, dry run and isolated Python", async () => {
      const cells = `@app.cell
def _():
    import plotly.graph_objects as go
    from wigglystuff import EdgeDraw, ScatterWidget
    return EdgeDraw, ScatterWidget, go


@app.cell
def _(go, lh_palette):
    _colors = lh_palette()
    _fig = go.Figure(go.Scatter(x=[0], y=[1], marker_color=_colors["blue"]))
    _chart = lh_plotly(_fig)
    assert _fig.layout.xaxis.automargin and _fig.layout.yaxis.automargin
    assert _fig.layout.dragmode is False
    _selectable = go.Figure(_fig)
    _selection = lh_plotly(_selectable, selectable=True)
    assert _selectable.layout.dragmode == "select"
    _chart
    return


@app.cell
def _():
    _fig, _ax = lh_mpl()
    assert _fig.dpi == 135 and _ax.patch.get_alpha() == 0
    _fig
    return


@app.cell
def _(
    EdgeDraw,
    ScatterWidget,
):
    assert lh_scatter_xy(ScatterWidget()).shape == (0, 2)
    _points = lh_scatter_xy(ScatterWidget(data=[{"x":0.3, "y":0.6, "color":"#1f77b4"}]))
    assert _points.tolist() == [[0.3, 0.6]]
    for _directed in (True, False):
        _graph = lh_graph_from(EdgeDraw(names=["A","B","C"], directed=_directed, links=[("A","B")]))
        assert _graph.is_directed() == _directed and _graph.has_edge("A", "B") and "C" in _graph
    return`;
      const { code, normalized } = normalizeNotebookSource("\ufeff```python\r\n" + cells.replaceAll("\n", "\r\n") + "\r\n```");
      assert.deepEqual(normalized, ["stripped_fence", "added_header", "added_run_guard"]);
      assert.match(code, /^import marimo\n/);
      assert.match(code, /def _\(go, lh_palette, lh_plotly\):/);
      assert.match(code, /def _\(lh_mpl\):/);
      assert.match(code, /if __name__ == "__main__":\n    app.run\(\)\n$/);
      assert.equal(normalizeNotebookSource(code).code, code);
      const checked = await runtime.validateCode(code);
      assert.ok(checked.ok, checked.ok ? "" : checked.error);
      assert.deepEqual(checked.warnings, []);
      const file = join(dir, "portable.py");
      fs.writeFileSync(file, code);
      // Keep the loop responsive to pooled HTTP socket events while the same
      // standalone Python test runs. A failing process still fails this check.
      await promisify(execFile)(runtime["python"], ["-I", file], { timeout: 20_000, windowsHide: true });
    });
    await t.test("Poka-Yoke layout validator blocks jitter, dead-space, and capped-chart regressions", async () => {
      const check = async (src: string) => runtime.validateCode(normalizeNotebookSource(src).code);
      const remount = await check(`@app.cell
def _():
    import marimo as mo
    return (mo,)

@app.cell
def _(mo):
    mat = mo.ui.matrix([[1.0, 0.0], [0.0, 1.0]])
    return (mat,)

@app.cell
def _(mat, mo):
    _v = mat.value
    mo.hstack([mat, mo.md(str(_v))])
    return`);
      assert.equal(remount.ok, false);
      assert.equal(remount.stage, "layout");
      assert.match(remount.error ?? "", /\[no-widget-remount\]/);

      const stacked = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(mo):
    mat = mo.ui.matrix([[1.0, 0.0], [0.0, 1.0]])
    mat
    return (mat,)

@app.cell
def _(go, lh_plotly, mat):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, mat.value[0][0]]))
    lh_plotly(_f)
    return`);
      assert.equal(stacked.ok, false);
      assert.equal(stacked.stage, "layout");
      assert.match(stacked.error ?? "", /\[side-by-side-panes\]/);

      const dynamicAxis = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(mo):
    s = mo.ui.slider(1, 5, value=2)
    s
    return (s,)

@app.cell
def _(go, lh_plotly, s):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, s.value]))
    _f.update_yaxes(range=[0, max(5, s.value * 2)])
    lh_plotly(_f)
    return`);
      assert.equal(dynamicAxis.ok, false);
      assert.equal(dynamicAxis.stage, "layout");
      assert.match(dynamicAxis.error ?? "", /\[locked-axes\]/);

      const cappedChart = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(go, lh_plotly, mo):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, 1]))
    mo.style(lh_plotly(_f), flex="0 1 450px")
    return`);
      assert.equal(cappedChart.ok, false);
      assert.equal(cappedChart.stage, "layout");
      assert.match(cappedChart.error ?? "", /\[fluid-charts\]/);

      const lensMismatch = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(go, lh_lenses, lh_plotly, mo):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, 1]))
    lenses = lh_lenses({"A": lh_plotly(_f, height=360), "B": lh_plotly(_f, height=360)})
    mo.hstack([lenses, lh_plotly(_f, height=420)], widths="equal")
    return (lenses,)`);
      assert.equal(lensMismatch.ok, false);
      assert.equal(lensMismatch.stage, "layout");
      assert.match(lensMismatch.error ?? "", /\[paired-chart-heights\]/);

      const tabMismatch = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(go, lh_lenses, lh_plotly):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, 1]))
    lh_lenses({"A": lh_plotly(_f, height=340), "B": lh_plotly(_f, height=420)})
    return`);
      assert.equal(tabMismatch.ok, false);
      assert.equal(tabMismatch.stage, "layout");
      assert.match(tabMismatch.error ?? "", /\[paired-chart-heights\]/);

      const longCodeLine = await check(`@app.cell
def _():
    import marimo as mo
    return (mo,)

@app.cell
def _(lh_code_lab):
    lab = lh_code_lab("${"x = " + "1 + ".repeat(24) + "1"}")
    lab
    return (lab,)`);
      assert.ok(longCodeLine.ok, longCodeLine.ok ? "" : longCodeLine.error);
      assert.match(longCodeLine.warnings.join(), /\[codelab-line-width\]/);

      const brTick = await check(`@app.cell
def _():
    import plotly.graph_objects as go
    return (go,)

@app.cell
def _(go, lh_plotly):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, 1]))
    _f.update_xaxes(title="Angle", tickvals=[0, 1], ticktext=["0°<br>start", "1°<br>end"])
    _f.update_layout(margin=dict(b=45))
    lh_plotly(_f)
    return`);
      assert.ok(brTick.ok, brTick.ok ? "" : brTick.error);
      assert.match(brTick.warnings.join(), /\[multiline-tick-margin\]/);

      const sweep = (sweepCell: string, params: string, use: string) => `@app.cell
def _():
    import marimo as mo
    from sklearn.svm import SVC
    return SVC, mo

@app.cell
def _(mo):
    g = mo.ui.slider(1, 5, value=2)
    g
    return (g,)

${sweepCell}@app.cell
def _(${params}):
    ${use}
    mo.md(f"{g.value}: {max(_scores)}")
    return`;
      const fits = "[SVC(gamma=k).fit([[0], [1]], [0, 1]).score([[0], [1]], [0, 1]) for k in (1, 2)]";
      const repeated = await check(sweep("", "SVC, g, mo", `_scores = ${fits}`));
      assert.ok(repeated.ok, repeated.ok ? "" : repeated.error);
      assert.match(repeated.warnings.join(), /\[repeated-fits\].*'g'/);
      const split = await check(sweep(`@app.cell\ndef _(SVC):\n    scores = ${fits}\n    return (scores,)\n\n`, "g, mo, scores", "_scores = scores"));
      assert.ok(split.ok, split.ok ? "" : split.error);
      assert.doesNotMatch(split.warnings.join(), /repeated-fits/);

      const tangle = (digits: string) => check(`@app.cell
def _():
    import marimo as mo
    from wigglystuff import TangleLatex
    f = mo.ui.anywidget(TangleLatex(latex=r"\\tangle{a}x", parameters={"a": {"value": 0.33, "min_value": 0, "max_value": 1, "step": 0.01${digits}}}))
    f
    return`);
      assert.match((await tangle("")).warnings.join(), /\[tangle-digits\]/);
      assert.doesNotMatch((await tangle(', "digits": 2')).warnings.join(), /tangle-digits/);

      const solid = await check(`@app.cell
def _():
    import plotly.graph_objects as go
    _f = go.Figure(go.Scatter3d(x=[0, 1], y=[0, 1], z=[0, 1]))
    _shown = lh_plotly(_f)
    assert (_f.layout.margin.l, _f.layout.margin.r, _f.layout.margin.b) == (0, 0, 0)
    _shown
    return`);
      assert.ok(solid.ok, solid.ok ? "" : solid.error);

      const loneSquare = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    from wigglystuff import GridDraw
    return GridDraw, go, mo

@app.cell
def _(GridDraw, lh_pane, mo):
    g = mo.ui.anywidget(GridDraw(rows=4, cols=4, width=220, height=220))
    lh_pane(g, "left", width="260px")
    return (g,)

@app.cell
def _(g, go, lh_pane, lh_plotly):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, len(g.dots)]))
    _f.update_yaxes(range=[0, 5], scaleanchor="x", scaleratio=1)
    lh_pane(lh_plotly(_f), "right")
    return`);
      assert.ok(loneSquare.ok, loneSquare.ok ? "" : loneSquare.error);

      const hidden = await check("s = mo.ui.slider(1, 3)\n# %%\nif s.value > 1:\n    mo.md('big')\nelse:\n    mo.md('small')");
      assert.ok(!hidden.ok);
      assert.match(hidden.error, /\[hidden-output\]/);
      const parallel = await check("m = LogisticRegression(n_jobs=-1)\nmo.md(str(m))");
      assert.ok(!parallel.ok);
      assert.match(parallel.error, /\[single-job\]/);
      const silent = await check("x = 1");
      assert.ok(!silent.ok);
      assert.equal(silent.stage, "layout");
      assert.match(silent.error, /\[nothing-shown\]/);
      const loose = await check("a = mo.ui.slider(1, 9)\nb = mo.ui.slider(1, 9)\nlh_plotly(go.Figure(go.Bar(x=['p', 'q'], y=[a.value, b.value])))");
      assert.ok(loose.ok, loose.ok ? "" : loose.error);
      assert.equal(loose.sliders, 2);
      assert.equal(loose.warnings.filter(text => text.includes("[free-axes]")).length, 1, "one note per axis, not per slider");
      const board = await check(`board = lh_board(points={"Start": (1, 1), "Goal": (8, 5)}, boxes=[(3, 2, 5, 4)], xlim=(0, 10), ylim=(0, 6), label="Drag the start or goal")
start, goal = board.points["Start"], board.points["Goal"]
board.draw([dict(x=[start[0], goal[0]], y=[start[1], goal[1]], name="Path")])
# %%
lh_metrics({"Distance": f"{math.dist(board.points['Start'], board.points['Goal']):.2f} m"})`);
      assert.ok(board.ok, board.ok ? "" : board.error);

      const traced = await check(`seen, q = [], ["A"]
s = lh_steps(graph={"A": ["B", "C"], "B": ["D"]}, levels=["one", "two", "three"], axes={"W": ("row", "column")})
W = np.zeros((2, 2), int)
s.add("Start", lists={"Queue": q}, grids={"W": W}, vars={"best": np.inf})
q.append("B"); W[0, 1] = 5; seen.append("A")
s.add("Expand A", on="A", path="AB", done=seen, tag={"A": "g=0"}, lists={"Queue": q}, grids={"W": W}, mark={"W": (0, 1), "Queue": -1})
s.add("Nothing new")
assert s.frames[0]["lists"]["Queue"] == ["A"] and s.frames[0]["grids"]["W"] == [[0, 0], [0, 0]], "steps keep their own copy"
assert s.frames[0]["vars"]["best"] == "∞" and s.frames[1]["path"] == ["A", "B"]
assert s.frames[2]["done"] == ["A"] and s.frames[2]["on"] == [] and s.frames[2]["mark"] == {}, "facts stay, focus does not"
s`);
      assert.ok(traced.ok, traced.ok ? "" : traced.error);
      const example = getWidgetHelp(["example"]);
      const shown = await check(example.slice(example.indexOf("lh_title("), example.indexOf("Why it works")));
      assert.ok(shown.ok, shown.ok ? "" : shown.error);
      assert.deepEqual(shown.warnings, [], "the example the model copies meets every rule");
      const thin = await check('lh_title("Why?", r"y = \\blue{x}")\nlh_plotly(go.Figure(go.Scatter(x=[1, 2], y=[1, 2])))');
      assert.ok(thin.ok, thin.ok ? "" : thin.error);
      assert.match(thin.warnings.join(), /\[unfinished\].*second linked view.*lh_metrics/);
      const essay = await check('lh_title("Why?")\nmo.md("' + "word ".repeat(200) + '")');
      assert.match(essay.warnings.join(), /\[wall-of-text\]/);

      const unknown = await check('s = lh_steps(graph={"A": "B"})\ns.add("x", on="Q")\ns');
      assert.ok(!unknown.ok);
      assert.equal(unknown.error, "ValueError: lh_steps: 'Q' is not in this drawing. Known: A, B\nAt: s.add(\"x\", on=\"Q\")", "a failure names the lesson line, not a traceback");

      const hiddenAnim = await check(`@app.cell
def _():
    import marimo as mo
    from wigglystuff import FormulaAnimation
    return FormulaAnimation, mo

@app.cell
def _(FormulaAnimation, mo):
    mo.accordion({"Steps": mo.ui.anywidget(FormulaAnimation(steps=[{"tex": "x=1", "note": "a"}]))})
    return`);
      assert.ok(hiddenAnim.ok, hiddenAnim.ok ? "" : hiddenAnim.error);
      assert.match(hiddenAnim.warnings.join(), /\[expanded-derivations\]/);

      const mismatchedRow = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(go, lh_plotly, mo):
    _a = go.Figure(go.Scatter(x=[0, 1], y=[0, 1]))
    _b = go.Figure(go.Scatter(x=[0, 1], y=[1, 0]))
    _a.update_layout(title="A", margin=dict(l=48, r=14, t=44, b=40))
    _b.update_layout(title="B", margin=dict(l=48, r=14, t=78, b=40))
    mo.hstack([lh_plotly(_a, height=340), lh_plotly(_b, height=420)], widths="equal", wrap=True)
    return`);
      assert.ok(!mismatchedRow.ok);
      assert.equal(mismatchedRow.stage, "layout");
      assert.match(mismatchedRow.error, /\[paired-chart-heights\]/);
      assert.match(mismatchedRow.error, /\[paired-top-margins\]/);

      const compliant = await check(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(lh_pane, mo):
    mat = mo.ui.matrix([[1.0, 0.0], [0.0, 1.0]])
    lh_pane(mat, "left", width="280px")
    return (mat,)

@app.cell
def _(go, lh_pane, lh_plotly, mat):
    _f = go.Figure(go.Scatter(x=[0, 1], y=[0, mat.value[0][0]]))
    _f.update_xaxes(range=[0, 2])
    _f.update_yaxes(range=[-3, 3])
    lh_pane(lh_plotly(_f), "right")
    return`);
      assert.ok(compliant.ok, compliant.ok ? "" : compliant.error);
      assert.deepEqual(compliant.warnings, []);
    });
    const validation = await runtime.validateCode(`\ufeff${draft.code}`);
    t.diagnostic(`sample: ${validation.durationMs} ms · warnings: ${validation.warnings.join("; ")}`);
    assert.ok(validation.ok, validation.ok ? "" : validation.error);
    assert.deepEqual(validation.warnings, []);
    const record = store.createVisualizer(draft);
    const response = await fetch(buildNotebookUrl(base, record.routeSlug, false), { redirect: "manual" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const html = await response.text();
    const assets = html.match(/\/lh-assets\/marimo-0\.25\.2-[a-f0-9]{12}\/assets\//)?.[0];
    assert.ok(assets);
    await t.test("only boot-tagged scripts serve localized MathJax references", async () => {
      const origin = new URL(base).origin;
      const obsolete = await fetch(`${origin}/lh-assets/marimo-${status.marimoVersion}/index.html`);
      assert.equal(obsolete.status, 404);
      assert.equal(obsolete.headers.get("cache-control"), "no-store");
      await obsolete.body?.cancel();
      const entry = html.match(/<script\b[^>]*src="([^"]+\/assets\/index-[^"]+\.js)"/)?.[1];
      assert.ok(entry && entry.startsWith(assets));
      const script = await fetch(origin + entry);
      assert.equal(script.status, 200);
      const source = await script.text();
      assert.match(script.headers.get("content-type") ?? "", /javascript/);
      assert.doesNotMatch(source, /cdn\.jsdelivr\.net\/npm\/mathjax/);
      assert.ok(source.includes(assets.replace("marimo-", "math-").replace("/assets/", "/mathjax/tex-mml-svg.js")));
      assert.match(script.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    });
    await t.test("notebook serves entry JS and CSS without preloading lazy pages or plots", async () => {
      assert.doesNotMatch(html, /<link\b[^>]*rel="modulepreload"[^>]*\/(?:run-page|Plot)-/);
      for (const pattern of [/<script\b[^>]*src="([^"]+\.js)"/g, /<link\b[^>]*href="([^"]+\.css)"/g]) {
        const entry: string | undefined = [...html.matchAll(pattern)].find(match => match[1]!.startsWith(assets + "index-"))?.[1];
        assert.ok(entry, `missing notebook asset matching ${pattern}`);
        const bundle: Response = await fetch(base + entry);
        assert.equal(bundle.status, 200);
        await bundle.body?.cancel();
      }
    });
    await t.test("only public assets are immutable; both mounts serve identity bytes and ranges", async () => {
      const asset = html.match(/(?:src|href)="(\/lh-assets\/marimo-[^/"]+\/assets\/[^/"]+-[\w-]{6,}\.(?:js|css))"/)?.[1];
      assert.ok(asset && asset.startsWith(assets));
      const origin = new URL(base).origin;
      const plain = await fetch(origin + asset, { headers: { "Accept-Encoding": "identity" } });
      const bytes = await plain.arrayBuffer();
      const etag = plain.headers.get("etag");
      assert.ok(etag);
      const requests: [Record<string, string>, number][] = [[{}, 200], [{ Range: "bytes=0-4095" }, 206], [{ "If-None-Match": etag }, 304]];
      for (const prefix of [origin, base]) {
        const policy = prefix === origin ? "public, max-age=31536000, immutable" : "no-store";
        for (const [headers, expected] of requests) {
          const cached: Response = await fetch(prefix + asset, { headers: { ...headers, "Accept-Encoding": "gzip" } });
          assert.equal(cached.status, expected);
          assert.equal(cached.headers.get("cache-control"), policy);
          assert.equal(cached.headers.get("content-encoding"), null);
          assert.equal(cached.headers.get("etag"), etag);
          if (expected === 206) {
            assert.equal(cached.headers.get("content-range"), `bytes 0-${Math.min(bytes.byteLength, 4096) - 1}/${bytes.byteLength}`);
            assert.deepEqual(await cached.arrayBuffer(), bytes.slice(0, 4096));
          } else if (expected === 200) assert.deepEqual(await cached.arrayBuffer(), bytes);
        }
      }
    });
    await t.test("the embedded bridge waits for output, even after all loading timers fire", () => {
      const bridge = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(match => match[0].includes("lh-marimo-ready"))?.[1];
      assert.ok(bridge);
      const messages: string[] = [];
      const timers: Array<() => void> = [];
      let measure!: () => void;
      let changed!: (records: unknown[]) => void;
      let disconnected = false;
      const root = { classList: { toggle() {}, contains() { return false; } }, dataset: {}, style: { removeProperty() {} } };
      const text = { data: "Loading…", parentElement: {
        closest: () => null, getBoundingClientRect: () => ({ height: 16 }), checkVisibility: () => true,
      } };
      const app = { isConnected: true, querySelectorAll: (selector: string) => selector.startsWith(".marimo-cell") ? [{ querySelectorAll: () => [] }] : [], querySelector: () => null };
      let now = 0;
      let poll: (() => void) | undefined;
      const storage = new Map([["MathJax-Menu-Settings", '{"renderer":"CHTML","explorer":true}']]);
      const win = { MathJax: { options: {} } };
      runInNewContext(bridge, {
        window: win, localStorage: { removeItem: storage.delete.bind(storage) },
        location: { search: "" }, URLSearchParams, HTMLElement: class {}, NodeFilter: { SHOW_TEXT: 4 },
        parent: { postMessage: ({ type }: { type: string }) => messages.push(type) },
        document: { addEventListener() {}, documentElement: root, body: root, readyState: "complete", getElementById: () => app,
          createTreeWalker: () => { const nodes = [text]; return { nextNode: () => nodes.pop() }; }, querySelectorAll: () => [],
          querySelector: (selector: string) => disconnected && selector.includes("disconnected-indicator") },
        addEventListener() {}, ResizeObserver: class { observe() {} disconnect() {} },
        MutationObserver: class { constructor(callback: typeof changed) { changed=callback; } observe() {} },
        requestAnimationFrame: (callback: () => void) => { measure = callback; return 1; },
        setTimeout: (callback: () => void) => timers.push(callback), clearTimeout() {},
        setInterval: (callback: () => void) => { poll = callback; return 1; }, clearInterval: () => { poll = undefined; },
        cancelAnimationFrame() {}, performance: { now: () => now },
      });
      assert.equal(storage.has("MathJax-Menu-Settings"), false);
      assert.deepEqual(structuredClone(win.MathJax.options), {
        enableMenu: false, enableAssistiveMml: false, enableExplorer: false, enableComplexity: false, enableEnrichment: false,
        menuOptions: { settings: { renderer: "SVG", assistiveMml: false, explorer: false, collapsible: false, autocollapse: false } },
      });
      measure();
      now = 100; poll?.();
      now = 45_000;
      for (const fire of timers.splice(0)) fire();
      timers.shift()!(); // final check across the polling-to-mutation handoff
      assert.deepEqual(messages, ["lh-marimo-ready"]);
      for (const value of ["", "⏳", "Connecting…", "Running..."]) {
        text.data = value; measure();
        assert.deepEqual(messages, ["lh-marimo-ready"]);
      }
      text.data = "42";
      changed([]); changed([]);
      assert.equal(timers.length,1);
      timers.shift()!();
      assert.deepEqual(messages, ["lh-marimo-ready", "lh-marimo-painted"]);
      assert.equal(poll, undefined, "bounded initial observation stops after deadline");
      now += 250;
      timers.shift()!();
      changed([]);
      assert.equal(timers.length,0);
      assert.deepEqual(messages, ["lh-marimo-ready", "lh-marimo-painted", "lh-marimo-settled"]);
      disconnected = true; changed([]); changed([]);
      assert.deepEqual(messages, ["lh-marimo-ready", "lh-marimo-painted", "lh-marimo-settled", "lh-marimo-disconnected"]);
    });
    await t.test("parent relayout nudges Vega charts once without synthetic resize on Plotly-only pages", () => {
      const bridge = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(match => match[0].includes("lh-marimo-ready"))?.[1];
      assert.ok(bridge);
      const win = new EventTarget();
      const heights: number[] = [];
      const parent = { postMessage: (msg: { height?: number }) => { if (msg.height) heights.push(msg.height); } };
      const root = { classList: { toggle() {}, contains: () => true }, dataset: {}, style: { removeProperty() {} } };
      const app = { querySelectorAll: () => [], scrollHeight: 200, getBoundingClientRect: () => ({ height: 200 }) };
      const timers = new Map<number, { ms: number; fire: () => void }>();
      let id = 0, nudges = 0, hasVega = false;
      win.addEventListener("resize", () => nudges++);
      runInNewContext(bridge, {
        window: win, parent, Event, addEventListener: win.addEventListener.bind(win),
        location: { search: "" }, URLSearchParams, HTMLElement: class {},
        document: {
          addEventListener() {}, documentElement: root, body: root, readyState: "complete", getElementById: () => app,
          querySelector: (sel: string) => (sel === "marimo-vega" && hasVega ? {} : null),
          querySelectorAll: () => [],
        },
        ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
        requestAnimationFrame: () => 1, cancelAnimationFrame() {},
        setTimeout: (fire: () => void, ms: number) => { timers.set(++id, { ms, fire }); return id; },
        clearTimeout: (key: number) => timers.delete(key),
        setInterval: () => 0, clearInterval() {},
      });
      // Initial completion polling has a separate deadline; inspect relayout timers only.
      assert.equal(timers.get(1)?.ms, 45_000); timers.clear(); id = 0;
      const relayout = (source: object) => win.dispatchEvent(Object.assign(new Event("message"),
        { source, data: { type: "lh-marimo-relayout" } }));
      relayout({});
      assert.equal(nudges, 0);
      relayout(parent);
      assert.equal(nudges, 0, "Plotly-only pages must not receive synthetic window resize nudges");
      assert.equal(id, 3);
      hasVega = true;
      relayout(parent);
      assert.equal(nudges, 1, "Vega pages receive one synthetic resize nudge");
      win.dispatchEvent(new Event("resize"));
      assert.equal(nudges, 2);
      assert.deepEqual([...timers.values()].map(timer => timer.ms), [0, 100, 280]);
      for (const timer of timers.values()) {
        timer.fire();
        app.scrollHeight++;
      }
      assert.deepEqual(heights, [200, 201, 202]);
    });
    const serverSettings = { ...trustedSettings, includeCode: false, sessionTtlSeconds: 300 };
    await runtime.updateSettings(serverSettings);
    assert.equal(runtime.status.restartRequired, true);
    assert.equal(runtime.status.baseUrl, status.baseUrl, "saving server settings must not stop live notebooks");
    await runtime.updateSettings(trustedSettings);
    assert.equal(runtime.status.restartRequired, false, "reverting to live settings clears the notice");
    const liveStandby = await readyWorker();
    const cleanExit = once(runtime["server"]!, "exit");
    const next = await runtime.restart(serverSettings);
    assert.deepEqual(await cleanExit, [73,null], "normal shutdown needs the owned cleanup receipt");
    assert.throws(() => process.kill(liveStandby, 0), { code: "ESRCH" });
    assert.equal(next.restartRequired, false);
    if (ownedPort) assert.equal(next.port, 38421, "restart should prefer the released port");
    assert.equal(next.phase, "ready");
    assert.ok((await runtime.installPackages(["numpy"])).installedPackages.includes("numpy"));
    await t.test("unexpected host exit invalidates ready and the next validation recovers", async () => {
      const { pid } = await health(next.baseUrl!);
      const exited = once(runtime["server"]!, "exit", { signal: AbortSignal.timeout(5000) });
      const stderr = runtime["server"]!.stderr!, cap = next.baseUrl!.split("/").at(-1)!, secret = runtime["secret"];
      stderr.emit("data", "x".repeat(2000) + "/r/abc123");
      stderr.emit("data", "def456/nb token=" + cap.slice(0,20));
      stderr.emit("data", cap.slice(20) + " secret=" + secret + " url=" + next.baseUrl);
      process.kill(pid, "SIGKILL");
      await exited;
      assert.equal(runtime.status.phase, "error");
      assert.equal(runtime.status.baseUrl, null);
      const log = runtime.status.error!;
      assert.ok(log.length <= 1800);
      assert.match(log,/\/r\/<cap>\/nb token=<redacted> secret=<redacted>/);
      assert.ok(!log.includes(cap) && !log.includes(secret) && !log.includes("abc123") && !log.includes("def456"));
      const result = await runtime.validateCode(header + "\n\n@app.cell\ndef _():\n    x = 42\n    [x]\n    return\n");
      assert.ok(result.ok, result.ok ? "" : result.error);
      const recovered = await runtime.ensureStarted();
      assert.equal(recovered.phase, "ready");
      assert.notEqual((await health(recovered.baseUrl!)).pid, pid);
    });
    await t.test("local wheel stage, adopt, and failed promotion restores active runtime", async () => {
      const { checkStagedWheel } = await import("./runtime-stage-fixture.ts");
      await checkStagedWheel(runtime, dir, serverSettings);
    });
  } finally { await runtime.dispose(); }
  assert.equal(runtime.status.phase, "idle");
  assert.equal(runtime.safeToRelease,false,"earlier unexpected SIGKILL remains sticky across later healthy starts/stops");
});
